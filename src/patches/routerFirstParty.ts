// Please see the note about writing patches in ./index

// Claude Code decides whether it talks to Anthropic's own API (first party) with one host list:
//   function Hd(e){if(e==="https://api.anthropic.com")return!0;try{let t=new URL(e).host;return["api.anthropic.com"].includes(t)}catch{return!1}}
// Pointing ANTHROPIC_BASE_URL at a local gateway makes that false, and with it Code Mode, claude.ai connectors and the
// subscription label all switch to their third-party behaviour. This adds the configured host (e.g. "127.0.0.1:8090")
// to the list, so a local router that forwards to api.anthropic.com is treated as first party.
const hostListPattern =
  /(return\[)("api\.anthropic\.com")(\]\.includes\([$\w]+\))/;

export const writeRouterFirstParty = (
  oldFile: string,
  host: string
): string | null => {
  const trimmed = host.trim();
  if (!trimmed) return null;
  let out = oldFile;
  const match = out.match(hostListPattern);
  if (match && match.index !== undefined) {
    const replacement = `${match[1]}${match[2]},${JSON.stringify(trimmed)}${match[3]}`;
    out =
      out.slice(0, match.index) +
      replacement +
      out.slice(match.index + match[0].length);
  }
  // An env token carries no plan, so the header would read "Claude API". The plan name can come from the environment.
  const labelPattern =
    /(case"pro":return"Claude Pro";default:return)"Claude API"/;
  if (labelPattern.test(out))
    out = out.replace(
      labelPattern,
      '$1 process.env.CLAUDE_CODE_PLAN_LABEL||"Claude API"'
    );
  return out === oldFile ? null : out;
};
