import { DockerManager, type CreateContainerConfig } from "./docker-manager";
import * as db from "../control-plane/db";
import { DEFAULT_AGENT_IMAGE, DEFAULT_PORT } from "../shared/constants";

interface CreateAgentOptions {
  agentId: string;
  agentName: string;
  image?: string;
  gpuCount?: number;
  shmSize?: number;
  extraVolumes?: string[];
  extraEnv?: string[];
}

export class NodeRuntime {
  private dockerManager: DockerManager;
  private agentContainerMap = new Map<string, string>(); // agentId → containerId
  private hostIP: string = "";
  private serverPort: number;
  private projectRoot: string;

  constructor(port?: number) {
    this.dockerManager = new DockerManager();
    this.serverPort = port || DEFAULT_PORT;
    // Resolve project root: env override or auto-detect from this file's location
    this.projectRoot = process.env.PROJECT_ROOT || import.meta.dir.replace(/\/packages\/server\/src\/node-runtime$/, "");
  }

  async init(): Promise<void> {
    await this.dockerManager.init();
    this.hostIP = await this.dockerManager.getHostIP();
    console.log(`[Runtime] Host IP: ${this.hostIP}`);
  }

  async createAgent(options: CreateAgentOptions): Promise<string> {
    const serverUrl = `ws://${this.hostIP}:${this.serverPort}/ws/agent`;
    const anthropicApiKey = process.env.ANTHROPIC_API_KEY || "";

    const extraVolumes = options.extraVolumes || [];
    // Add extra volumes from env
    if (process.env.AGENT_EXTRA_VOLUMES) {
      extraVolumes.push(...process.env.AGENT_EXTRA_VOLUMES.split(",").filter(Boolean));
    }

    const extraEnv = options.extraEnv || [];
    if (process.env.AGENT_EXTRA_ENV) {
      extraEnv.push(...process.env.AGENT_EXTRA_ENV.split(",").filter(Boolean));
    }

    const serverImage = process.env.AGENT_IMAGE || DEFAULT_AGENT_IMAGE;

    const config: CreateContainerConfig = {
      agentId: options.agentId,
      agentName: options.agentName,
      serverUrl,
      anthropicApiKey,
      image: options.image || serverImage,
      gpuCount: options.gpuCount,
      shmSize: options.shmSize,
      extraVolumes,
      extraEnv,
      serverImage,
      projectRoot: this.projectRoot,
    };

    const containerId = await this.dockerManager.create(config);
    this.agentContainerMap.set(options.agentId, containerId);
    return containerId;
  }

  async destroyAgent(agentId: string): Promise<void> {
    const containerId = this.agentContainerMap.get(agentId);
    if (containerId) {
      await this.dockerManager.destroy(containerId);
      this.agentContainerMap.delete(agentId);
    } else {
      // Try to find container from db
      const agent = db.getAgent(agentId);
      if (agent?.container_id) {
        await this.dockerManager.destroy(agent.container_id);
      }
    }
  }

  async destroyAllAgents(): Promise<void> {
    const promises: Promise<void>[] = [];
    for (const [agentId] of this.agentContainerMap) {
      promises.push(this.destroyAgent(agentId));
    }
    await Promise.allSettled(promises);

    // Also clean up any orphaned containers
    try {
      const containers = await this.dockerManager.listAgentContainers();
      for (const info of containers) {
        await this.dockerManager.destroy(info.Id);
      }
    } catch (err) {
      console.error("[Runtime] Error cleaning orphaned containers:", err);
    }
  }

  getContainerId(agentId: string): string | undefined {
    return this.agentContainerMap.get(agentId);
  }
}
