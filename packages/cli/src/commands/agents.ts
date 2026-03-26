import { Command } from "commander";
import { ApiClient } from "../lib/api-client.js";
import { getConfig, isJsonOutput } from "../main.js";
import { table, statusIcon, formatAgent, formatMessage } from "../lib/format.js";

export function createAgentsCommand(): Command {
  const agents = new Command("agents")
    .description("Manage agents");

  agents
    .command("list")
    .description("List all agents")
    .action(async () => {
      const client = new ApiClient(getConfig().httpUrl);
      const agentList = await client.listAgents();

      if (isJsonOutput()) {
        console.log(JSON.stringify(agentList, null, 2));
        return;
      }

      if (agentList.length === 0) {
        console.log("No agents found.");
        return;
      }

      const rows = agentList.map((a) => [
        a.id.slice(0, 8),
        a.name,
        statusIcon(a.status),
        a.node_id.slice(0, 8),
        a.image.split("/").pop() || a.image,
      ]);
      console.log(table(["ID", "NAME", "STATUS", "NODE", "IMAGE"], rows));
    });

  agents
    .command("get")
    .description("Show agent details")
    .argument("<id>", "Agent ID or name")
    .action(async (id: string) => {
      const client = new ApiClient(getConfig().httpUrl);
      const agent = await client.getAgent(id);

      if (isJsonOutput()) {
        console.log(JSON.stringify(agent, null, 2));
        return;
      }

      console.log(formatAgent(agent));
    });

  agents
    .command("create")
    .description("Create a new agent")
    .requiredOption("-n, --name <name>", "Agent name")
    .option("-i, --image <image>", "Container image")
    .option("-g, --gpu-count <n>", "Number of GPUs", parseInt)
    .option("-s, --shm-size <size>", "Shared memory size (bytes)", parseInt)
    .option("--volume <v>", "Extra volume mount (repeatable)", collect, [])
    .option("--env <e>", "Extra environment variable (repeatable)", collect, [])
    .option("--skill <s>", "Skill to inject (repeatable, default: all)", collect, [])
    .action(async (opts) => {
      const client = new ApiClient(getConfig().httpUrl);
      const agent = await client.createAgent({
        name: opts.name,
        image: opts.image,
        gpu_count: opts.gpuCount,
        shm_size: opts.shmSize,
        extra_volumes: opts.volume.length > 0 ? opts.volume : undefined,
        extra_env: opts.env.length > 0 ? opts.env : undefined,
        skills: opts.skill.length > 0 ? opts.skill : undefined,
      });

      if (isJsonOutput()) {
        console.log(JSON.stringify(agent, null, 2));
        return;
      }

      console.log(`Agent created: ${agent.name} (${agent.id})`);
    });

  agents
    .command("destroy")
    .description("Destroy an agent")
    .argument("<id>", "Agent ID or name")
    .option("-f, --force", "Skip confirmation")
    .action(async (id: string, opts) => {
      if (!opts.force) {
        process.stdout.write(`Destroy agent ${id}? [y/N] `);
        const answer = await readLine();
        if (answer.toLowerCase() !== "y") {
          console.log("Aborted.");
          return;
        }
      }

      const client = new ApiClient(getConfig().httpUrl);
      await client.deleteAgent(id);

      if (isJsonOutput()) {
        console.log(JSON.stringify({ ok: true }));
        return;
      }

      console.log(`Agent ${id} destroyed.`);
    });

  agents
    .command("send")
    .description("Send a message to an agent")
    .argument("<id>", "Agent ID or name")
    .argument("<message>", "Message content")
    .option("--from <agent_id>", "Sender agent ID or name (for agent-to-agent messages)")
    .action(async (id: string, message: string, opts: { from?: string }) => {
      const client = new ApiClient(getConfig().httpUrl);
      const msg = await client.sendMessage(id, message, opts.from);

      if (isJsonOutput()) {
        console.log(JSON.stringify(msg, null, 2));
        return;
      }

      console.log(`Message sent (${msg.id})`);
    });

  agents
    .command("messages")
    .description("View message history for an agent")
    .argument("<id>", "Agent ID or name")
    .action(async (id: string) => {
      const client = new ApiClient(getConfig().httpUrl);
      const messages = await client.listMessages(id);

      if (isJsonOutput()) {
        console.log(JSON.stringify(messages, null, 2));
        return;
      }

      if (messages.length === 0) {
        console.log("No messages.");
        return;
      }

      for (const msg of messages) {
        console.log(formatMessage(msg));
      }
    });

  agents
    .command("prune")
    .description("Remove all stopped and errored agents")
    .action(async () => {
      const client = new ApiClient(getConfig().httpUrl);
      const result = await client.pruneAgents();

      if (isJsonOutput()) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      console.log(`Pruned ${result.removed} agent(s).`);
    });

  return agents;
}

// --- Helpers ---

function collect(value: string, prev: string[]): string[] {
  return prev.concat([value]);
}

function readLine(): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
      if (data.includes("\n")) {
        process.stdin.removeAllListeners("data");
        process.stdin.pause();
        resolve(data.trim());
      }
    });
    process.stdin.resume();
  });
}
