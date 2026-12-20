import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { renderAgentCompose } from './agent-bundle.js';
import {
  installCommands,
  installUrl,
  parseInstallFile,
  renderUnixInstaller,
  renderWindowsInstaller,
} from './installer.js';

const options = {
  controlPlaneUrl: 'https://api.example.com',
  pairCode: 'ABCD-EFGH',
  image: 'ghcr.io/owner/craftctl-agent:stable',
};

/** The compose file between the installer's embedding markers. */
function embedded(script: string, start: string, end: string): string {
  const from = script.indexOf(start) + start.length;
  return script.slice(from, script.indexOf(end, from));
}

describe('parseInstallFile', () => {
  it('accepts generated codes with a script type', () => {
    expect(parseInstallFile('ABCD-EFGH.ps1')).toEqual({ code: 'ABCD-EFGH', kind: 'ps1' });
    expect(parseInstallFile('Z2X9-MNPQ.sh')).toEqual({ code: 'Z2X9-MNPQ', kind: 'sh' });
  });

  it('rejects everything else', () => {
    for (const file of [
      'ABCD-EFGH',
      'ABCD-EFGH.bat',
      'abcd-efgh.sh',
      'ABCD-EFG1.sh',
      'ABCDEFGH.sh',
      'x/ABCD-EFGH.sh',
    ]) {
      expect(parseInstallFile(file), file).toBeNull();
    }
  });
});

describe('installCommands', () => {
  it('builds one command per platform', () => {
    expect(installUrl('https://api.example.com/', 'ABCD-EFGH', 'sh')).toBe(
      'https://api.example.com/install/ABCD-EFGH.sh',
    );
    expect(installCommands('http://192.168.1.50:8080', 'ABCD-EFGH')).toEqual({
      windows: 'irm http://192.168.1.50:8080/install/ABCD-EFGH.ps1 | iex',
      unix: 'curl -fsSL http://192.168.1.50:8080/install/ABCD-EFGH.sh | sh',
    });
  });
});

describe('renderWindowsInstaller', () => {
  const script = renderWindowsInstaller(options);

  it('embeds the same compose.yaml that /setup start attaches', () => {
    const compose = embedded(script, "$Compose = @'\n", "\n'@");
    expect(parse(compose)).toEqual(parse(renderAgentCompose(options)));
  });

  it('runs in a script block so it never closes the window, and can finish after a restart', () => {
    expect(script).toMatch(/^& \{$/m);
    expect(script.trimEnd().endsWith('}')).toBe(true);
    expect(script).not.toMatch(/^\s*exit\b/m);
    expect(script).toContain('winget install -e --id Docker.DockerDesktop');
    expect(script).toContain('CurrentVersion\\RunOnce');
    expect(script).toContain('docker compose up -d');
  });
});

describe('renderUnixInstaller', () => {
  const script = renderUnixInstaller(options);

  it('embeds the same compose.yaml in a quoted heredoc', () => {
    expect(script.startsWith('#!/bin/sh\n')).toBe(true);
    const compose = embedded(script, "<<'LAZYBONES_COMPOSE'\n", '\nLAZYBONES_COMPOSE\n');
    expect(parse(compose)).toEqual(parse(renderAgentCompose(options)));
  });

  it('installs Docker on Linux and starts the agent', () => {
    expect(script).toContain('curl -fsSL https://get.docker.com');
    expect(script).toContain('compose up -d');
  });
});

describe('embedding safety', () => {
  it('keeps hostile values inside the embedded file', () => {
    const hostile = {
      ...options,
      controlPlaneUrl: "x\n'@\nRemove-Item C:\\",
      pairCode: 'x\nLAZYBONES_COMPOSE\nrm -rf ~',
    };
    const ps = renderWindowsInstaller(hostile);
    const sh = renderUnixInstaller(hostile);
    // Values are quoted onto one line, so no line can end the embedding early
    expect(ps.split('\n').filter((line) => line.startsWith("'@"))).toHaveLength(2);
    expect(sh.split('\n').filter((line) => line === 'LAZYBONES_COMPOSE')).toHaveLength(1);
    const compose = parse(embedded(sh, "<<'LAZYBONES_COMPOSE'\n", '\nLAZYBONES_COMPOSE\n')) as {
      services: { agent: { environment: Record<string, string> } };
    };
    expect(compose.services.agent.environment.PAIR_CODE).toBe(hostile.pairCode);
    expect(compose.services.agent.environment.CONTROL_PLANE_URL).toBe(hostile.controlPlaneUrl);
  });
});
