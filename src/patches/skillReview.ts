// Please see the note about writing patches in ./index

// Claude Code's background memory pass (the "memory extraction subagent") forks the conversation after a turn and may
// only write .md files inside the memory directory. It has no notion of skills. This patch gives that same pass a
// skill-upkeep job in the shape Hermes uses (procedures, pitfalls and the user's task preferences go to skills; memory
// stays for facts), with Hermes's safety rules:
//   - writes are allowed only under ~/.claude/skills/<name>/ (SKILL.md, references/*.md), only for skills whose
//     frontmatter says `created_by: agent` (a new skill must carry it), never a pinned one, never a delete;
//   - Claude Code's own Write/Edit "read before write" rule is what makes the model re-read a skill before patching it;
//   - the skill section joins every Nth pass (CLAUDE_SKILL_REVIEW_EVERY, default 1: Claude Code's own cadence already spaces the passes); CLAUDE_SKILL_REVIEW=0 turns it off.
//
// Sites (minified names vary, so both are matched structurally):
//   function ait(e,r){...return e.endsWith(".md")&&!o&&OAe(e,r)}            memory write-path check (also used by rm)
//   ...if((n.name===st||n.name===Ft)&&"file_path"in h){let I=h.file_path;if(typeof I==="string"&&ait(I,e))return{...}}
//   ...,...[]].join(`\n`)                                                      end of the extraction prompt's line list

const writeBranchPattern =
  /if\(\(([$\w]+)\.name===([$\w]+)\|\|\1\.name===([$\w]+)\)&&"file_path"in ([$\w]+)\)\{let ([$\w]+)=\4\.file_path;if\(typeof \5==="string"&&([$\w]+)\(\5,([$\w]+)\)\)return\{behavior:"allow",updatedInput:\4\}\}/;

// The fork's tool gate first asks the ordinary permission rules, and those call anything under .claude/ (but the memory
// directory) "a sensitive file". Our guard has already decided for skill paths, so it lifts that refusal for them:
//   ...W=await Q(n,h,...,{crashIsObjection:!0}),me=...;if(W!==null&&!me)return H(n,W.message??"a configured permission rule blocks ...
const ruleDenyPattern =
  /([$\w]+)=await ([$\w]+)\(([$\w]+),([$\w]+),[$\w]+&&[$\w]+\.has\(\3\.name\)\?[$\w]+:[$\w]+,\{crashIsObjection:!0\}\),([$\w]+)=[^;]{0,700};if\(\1!==null&&!\5\)return ([$\w]+)\(\3,\1\.message\?\?"a configured permission rule blocks this call for the memory agent"/;

const promptTailPattern =
  /(\.\.\.[$\w]+\(\)\?\["","Do not save anything in these messages that a connector or other MCP server returned[^\]]*\]:\[\]),\.\.\.\[\]\]\.join\(/;

/** Whether a Write/Edit of `p` (tool `t`, input `i`) is a permitted skill write. Self-contained: it is injected as source. */
export const skillWriteGuardSource = `function(p,t,i){
if(process.env.CLAUDE_SKILL_REVIEW==="0")return false;
try{
var R=import.meta.require||process.getBuiltinModule,fs=R("node:fs"),pa=R("node:path"),os=R("node:os");
var root=pa.resolve(process.env.CLAUDE_SKILLS_DIR||pa.join(os.homedir(),".claude","skills"));
var rp=pa.resolve(p);
if(!rp.startsWith(root+pa.sep)||!rp.endsWith(".md"))return false;
var rel=rp.slice(root.length+1).split(pa.sep);
if(rel.length<2||rel.length>3||rel.some(function(s){return s===".."||s[0]==="."}))return false;
if(!/^[a-z0-9][a-z0-9-]{0,63}$/.test(rel[0]))return false;
if(rel.length===3&&rel[1]!=="references"&&rel[1]!=="templates")return false;
var marker=/^created_by:[ \\t]*agent[ \\t]*$/m,pinned=/^pinned:[ \\t]*true[ \\t]*$/m;
var md=pa.join(root,rel[0],"SKILL.md");
if(fs.existsSync(md)){
var head=fs.readFileSync(md,"utf8").slice(0,2000);
if(!marker.test(head)||pinned.test(head))return false;
if(t==="Write"&&rp===md&&!(typeof i.content==="string"&&marker.test(i.content.slice(0,2000))))return false;
return true}
return rel.length===2&&rel[1]==="SKILL.md"&&t==="Write"&&typeof i.content==="string"&&marker.test(i.content.slice(0,2000))
}catch(e){return false}
}`;

export const skillUpkeepLines = [
  '## Skill upkeep (this pass only)',
  '',
  'Skills record how to do a kind of task for THIS user: the procedure in order, the commands that work, how the user wants the result to look, and the pitfalls that cost time. Memory is who the user is and facts about the environment. Anything about HOW to do a kind of task belongs in a skill, not in a memory file.',
  '',
  'Skills live in ~/.claude/skills/<name>/SKILL.md, with optional references/<topic>.md files. In this pass you may Write or Edit .md files there, but only for skills whose frontmatter has `created_by: agent`, and never delete one. Do not touch any other skill; if one of those needs a change, mention it in one sentence instead.',
  '',
  'Act when the last messages show any of these: the user corrected your style, format, verbosity or workflow for a kind of task; a non-trivial technique, fix or workaround came up that a future session would repeat; a skill that was loaded turned out wrong or missing a step.',
  '',
  'Prefer, in this order: (1) patch an agent skill that was in play; (2) patch an existing agent skill that covers the class (Glob ~/.claude/skills/*/SKILL.md and Read the frontmatter); (3) add references/<topic>.md under one; (4) create a new skill named for the class of task, lowercase-with-hyphens, never a PR number, an error string or a "fix-X" session artifact.',
  '',
  'A new SKILL.md starts with frontmatter: name, description (one line: when to use it) and `created_by: agent`. The body is the steps in order with concrete commands; each pitfall is a general rule plus one clause of why. No dates, ticket numbers or quoted user text. A rule appears once: strengthen the existing sentence instead of adding a second copy, and fix a wrong sentence in place instead of appending a correction.',
  '',
  'Leave out: failures caused by the environment (missing binary, unconfigured credentials), claims that a tool is broken, errors that resolved on retry, one-off task narratives, and attempts that never found a working method. If nothing qualifies, do not write a skill.',
];

const promptBlockSource = (): string =>
  `(0,function(){var n=Number(process.env.CLAUDE_SKILL_REVIEW_EVERY)||1;if(process.env.CLAUDE_SKILL_REVIEW==="0")return[];globalThis.__ccSkillPass=(globalThis.__ccSkillPass|0)+1;if(globalThis.__ccSkillPass%n!==0)return[];return[""].concat(${JSON.stringify(skillUpkeepLines)})})()`;

export const writeSkillReview = (oldFile: string): string | null => {
  const write = oldFile.match(writeBranchPattern);
  const tail = oldFile.match(promptTailPattern);
  if (!write || write.index === undefined || !tail || tail.index === undefined)
    return null;

  const [whole, tool, , , input, path, check, dir] = write;
  const allowed = `${check}(${path},${dir}))`;
  if (!whole.includes(allowed)) return null;
  const replacement = whole.replace(
    allowed,
    () =>
      `(${check}(${path},${dir})||(${skillWriteGuardSource})(${path},${tool}.name,${input})))`
  );

  const withWrite =
    oldFile.slice(0, write.index) +
    replacement +
    oldFile.slice(write.index + whole.length);
  const deny = withWrite.match(ruleDenyPattern);
  if (!deny || deny.index === undefined) return null;
  const [denyWhole, denied, , toolVar, inputVar, exempt] = deny;
  const lifted = denyWhole.replace(
    `if(${denied}!==null&&!${exempt})`,
    () =>
      `if(${denied}!==null&&!${exempt}&&!(typeof ${inputVar}.file_path==="string"&&(${skillWriteGuardSource})(${inputVar}.file_path,${toolVar}.name,${inputVar})))`
  );
  if (lifted === denyWhole) return null;
  const withLift =
    withWrite.slice(0, deny.index) +
    lifted +
    withWrite.slice(deny.index + denyWhole.length);
  return withLift.replace(
    promptTailPattern,
    (_m, head: string) => `${head},...${promptBlockSource()}].join(`
  );
};
