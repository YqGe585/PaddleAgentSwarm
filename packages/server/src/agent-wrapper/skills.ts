import { existsSync, mkdirSync, readdirSync, copyFileSync, statSync } from "fs";
import { join } from "path";

const SKILLS_SOURCE = "/opt/agent-swarm/user_skills";
const SKILLS_TARGET = "/workspace/.claude/skills";

export function copySkillsToWorkspace(): void {
  if (!existsSync(SKILLS_SOURCE)) {
    console.log("[Skills] No user_skills directory found, skipping");
    return;
  }

  const allSkills = readdirSync(SKILLS_SOURCE).filter(name =>
    statSync(join(SKILLS_SOURCE, name)).isDirectory()
  );

  const requested = process.env.AGENT_SKILLS
    ? process.env.AGENT_SKILLS.split(",").filter(Boolean)
    : allSkills;

  const skills = requested.filter(name => allSkills.includes(name));
  if (skills.length === 0) {
    console.log("[Skills] No matching skills to inject");
    return;
  }

  mkdirSync(SKILLS_TARGET, { recursive: true });
  for (const skillName of skills) {
    copyDirSync(join(SKILLS_SOURCE, skillName), join(SKILLS_TARGET, skillName));
    console.log(`[Skills] Injected: ${skillName}`);
  }
}

function copyDirSync(src: string, dst: string): void {
  mkdirSync(dst, { recursive: true });
  for (const entry of readdirSync(src)) {
    const srcPath = join(src, entry);
    const dstPath = join(dst, entry);
    statSync(srcPath).isDirectory()
      ? copyDirSync(srcPath, dstPath)
      : copyFileSync(srcPath, dstPath);
  }
}
