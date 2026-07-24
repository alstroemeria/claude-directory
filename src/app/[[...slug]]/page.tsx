import { claudeDir } from "@/lib/claude-paths";
import { listDir } from "@/lib/tree";
import { readMemory } from "@/lib/memory";
import { readProjects } from "@/lib/sessions";
import { readSettings } from "@/lib/settings";
import { readClaudeMd } from "@/lib/claude-md";
import { readAgents } from "@/lib/agents";
import { readSkills } from "@/lib/skills";
import { readHooks } from "@/lib/hooks";
import { readPlans } from "@/lib/plans";
import { readTeams } from "@/lib/teams";
import { readTodos } from "@/lib/todos";
import { readTaskLists } from "@/lib/tasks";
import { readHistory } from "@/lib/history";
import { readPlugins } from "@/lib/plugins";
import { readCommands } from "@/lib/commands";
import { readJobs } from "@/lib/jobs";
import { readStats } from "@/lib/stats";
import { listProjectRoots } from "@/lib/project-scope";
import { Shell } from "../shell";

export const dynamic = "force-dynamic";

export default async function Page() {
  const [
    rootEntries,
    projectRoots,
    memory,
    sessions,
    settings,
    claudeMd,
    agents,
    skills,
    hooks,
    plans,
    teams,
    todos,
    tasks,
    history,
    plugins,
    commands,
    jobs,
    stats,
  ] = await Promise.all([
    // ~/.claude may not exist yet (brand-new machine, or CLAUDE_CONFIG_DIR
    // pointing at a fresh fixture) — render the empty dashboard, not a 500.
    listDir(claudeDir).catch(() => []),
    listProjectRoots(),
    readMemory(),
    readProjects(),
    readSettings(),
    readClaudeMd(),
    readAgents(),
    readSkills(),
    readHooks(),
    readPlans(),
    readTeams(),
    readTodos(),
    readTaskLists(),
    readHistory(),
    readPlugins(),
    readCommands(),
    readJobs(),
    readStats(),
  ]);
  return (
    <Shell
      rootPath={claudeDir}
      rootEntries={rootEntries}
      projectRoots={projectRoots}
      memory={memory}
      sessions={sessions}
      settings={settings}
      claudeMd={claudeMd}
      agents={agents}
      skills={skills}
      hooks={hooks}
      plans={plans}
      teams={teams}
      todos={todos}
      tasks={tasks}
      history={history}
      plugins={plugins}
      commands={commands}
      jobs={jobs}
      stats={stats}
    />
  );
}
