import { describe, expect, it } from 'vitest';
import { writeRouterFirstParty } from './routerFirstParty';

const source =
  'function Hd(e){if(e==="https://api.anthropic.com")return!0;try{let t=new URL(e).host;return["api.anthropic.com"].includes(t)}catch{return!1}}';

describe('writeRouterFirstParty', () => {
  it('adds the host to the first-party list', () => {
    const out = writeRouterFirstParty(source, '127.0.0.1:8090');
    expect(out).toContain('["api.anthropic.com","127.0.0.1:8090"].includes(t)');
  });

  it('lets the environment name the plan', () => {
    const label =
      'function g(){switch(v){case"max":return"Claude Max";case"pro":return"Claude Pro";default:return"Claude API"}}';
    expect(writeRouterFirstParty(label, 'x:1')).toContain(
      'default:return process.env.CLAUDE_CODE_PLAN_LABEL||"Claude API"'
    );
  });

  it('does nothing without a host or without the list', () => {
    expect(writeRouterFirstParty(source, ' ')).toBeNull();
    expect(writeRouterFirstParty('function a(){}', 'x:1')).toBeNull();
  });
});
