export const DEFAULT_PORT = 8081;
export const DB_PATH = process.env.DATA_DIR
  ? `${process.env.DATA_DIR}/agent-swarm.db`
  : "/data/agent-swarm.db";
export const DOCKER_NETWORK = "agent-swarm-net";
export const DEFAULT_AGENT_IMAGE =
  "agentswarm-image:v1.0";
// export const DEFAULT_AGENT_IMAGE =
//   "ccr-2vdh3abv-pub.cnc.bj.baidubce.com/paddlepaddle/paddle:3.0.0-gpu-cuda12.6-cudnn9.5-trt10.5";
export const AGENT_REGISTER_TIMEOUT_MS = 30_000;
export const IDLE_TIMEOUT_MS = 2_000;
