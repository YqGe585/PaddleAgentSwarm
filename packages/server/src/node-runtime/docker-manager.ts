import Dockerode from "dockerode";
import { DOCKER_NETWORK, DEFAULT_AGENT_IMAGE } from "../shared/constants";

export interface CreateContainerConfig {
  agentId: string;
  agentName: string;
  serverUrl: string;
  anthropicApiKey: string;
  image?: string;
  gpuCount?: number;
  shmSize?: number;
  extraVolumes?: string[];
  extraEnv?: string[];
  serverImage: string;
  projectRoot: string; // Host path to agent-swarm project root
}

export class DockerManager {
  private docker: Dockerode;
  private networkAvailable = false;

  constructor() {
    this.docker = new Dockerode({ socketPath: "/var/run/docker.sock" });
  }

  async init(): Promise<void> {
    // Verify docker connection
    await this.docker.ping();
    console.log("[Docker] Connected to Docker daemon");
    this.networkAvailable = await this.ensureNetwork();
  }

  async getHostIP(): Promise<string> {
    // Try environment variable first
    if (process.env.HOST_IP) return process.env.HOST_IP;

    // Try to detect: read default gateway from /proc/net/route
    try {
      const proc = Bun.spawn(["hostname", "-I"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const output = await new Response(proc.stdout).text();
      const ip = output.trim().split(/\s+/)[0];
      if (ip && ip !== "127.0.0.1") return ip;
    } catch {}

    // Try reading default route
    try {
      const proc = Bun.spawn(["ip", "route", "show", "default"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const output = await new Response(proc.stdout).text();
      // default via 172.17.0.1 dev eth0
      const match = output.match(/default via (\S+)/);
      if (match) return match[1];
    } catch {}

    // Fallback: use docker bridge gateway
    try {
      const network = await this.docker.getNetwork("bridge").inspect();
      const gateway = network.IPAM?.Config?.[0]?.Gateway;
      if (gateway) return gateway;
    } catch {}

    return "172.17.0.1"; // Docker default gateway
  }

  private async ensureNetwork(): Promise<boolean> {
    try {
      await this.docker.getNetwork(DOCKER_NETWORK).inspect();
      console.log(`[Docker] Network ${DOCKER_NETWORK} exists`);
      return true;
    } catch {
      try {
        await this.docker.createNetwork({
          Name: DOCKER_NETWORK,
          Driver: "bridge",
        });
        console.log(`[Docker] Created network ${DOCKER_NETWORK}`);
        return true;
      } catch (err) {
        console.warn(`[Docker] Failed to create network ${DOCKER_NETWORK}, will use host network for agents:`, (err as Error).message);
        return false;
      }
    }
  }

  async create(config: CreateContainerConfig): Promise<string> {
    const image = config.image || config.serverImage || DEFAULT_AGENT_IMAGE;

    // Derive HTTP URL from WS URL for the swarm CLI
    const httpUrl = config.serverUrl
      .replace(/^ws:/, "http:")
      .replace(/^wss:/, "https:")
      .replace(/\/ws\/agent$/, "");

    const env = [
      `SERVER_URL=${config.serverUrl}`,
      `SWARM_SERVER=${httpUrl}`,
      `AGENT_ID=${config.agentId}`,
      `AGENT_NAME=${config.agentName}`,
      `ANTHROPIC_API_KEY=${config.anthropicApiKey}`,
    ];

    if (config.extraEnv) {
      env.push(...config.extraEnv);
    }

    const binds: string[] = [
      // Mount agent-swarm code from host into container
      `${config.projectRoot}:/opt/agent-swarm:ro`,
    ];
    if (config.extraVolumes) {
      binds.push(...config.extraVolumes);
    }

    const gpuCount = config.gpuCount ?? Number(process.env.AGENT_GPU_COUNT || "1");
    const shmSize = config.shmSize ?? parseShmSize(process.env.AGENT_SHM_SIZE || "128g");

    const networkMode = this.networkAvailable ? DOCKER_NETWORK : "host";

    const containerConfig: Dockerode.ContainerCreateOptions = {
      name: `agentswarm_${config.agentName}`,
      Image: image,
      Entrypoint: ["/root/.bun/bin/bun"],
      Cmd: ["run", "/opt/agent-swarm/packages/server/src/main.ts", "--agent-only"],
      Env: env,
      Labels: {
        "agent-swarm": "true",
        "agent-swarm.agent-id": config.agentId,
        "agent-swarm.agent-name": config.agentName,
      },
      HostConfig: {
        NetworkMode: networkMode,
        ShmSize: shmSize,
        Binds: binds,
        Runtime: "nvidia",
        DeviceRequests: [
          {
            Count: gpuCount,
            Capabilities: [["gpu"]],
          },
        ],
      },
    };

    const container = await this.docker.createContainer(containerConfig);
    await container.start();

    const info = await container.inspect();
    const containerId = info.Id;
    console.log(`[Docker] Created container ${containerId.slice(0, 12)} for agent ${config.agentId}`);

    return containerId;
  }

  async destroy(containerId: string): Promise<void> {
    try {
      const container = this.docker.getContainer(containerId);
      try {
        await container.stop({ t: 5 });
      } catch {
        // Container might already be stopped
      }
      await container.remove({ force: true });
      console.log(`[Docker] Destroyed container ${containerId.slice(0, 12)}`);
    } catch (err: any) {
      // Ignore 409 "removal already in progress" (e.g. concurrent destroy calls)
      if (err?.statusCode === 409) {
        console.log(`[Docker] Container ${containerId.slice(0, 12)} removal already in progress, skipping`);
        return;
      }
      console.error(`[Docker] Error destroying container ${containerId}:`, err);
    }
  }

  async listAgentContainers(): Promise<Dockerode.ContainerInfo[]> {
    return this.docker.listContainers({
      all: true,
      filters: { label: ["agent-swarm=true"] },
    });
  }
}

function parseShmSize(sizeStr: string): number {
  const match = sizeStr.match(/^(\d+)([gmk]?)b?$/i);
  if (!match) return 128 * 1024 ** 3; // 128GB default
  const num = parseInt(match[1]);
  const unit = (match[2] || "b").toLowerCase();
  switch (unit) {
    case "g":
      return num * 1024 ** 3;
    case "m":
      return num * 1024 ** 2;
    case "k":
      return num * 1024;
    default:
      return num;
  }
}
