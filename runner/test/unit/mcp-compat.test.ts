// Backward-compatibility matrix for Threadbear's MCP / dynamic tool argument
// schemas. A resumed Claude or Codex session keeps the tool definition it
// loaded when it started and keeps calling older argument shapes
// (docs/protocol/needs-you.md, "One reply"). Removing or renaming an accepted
// argument breaks live resumed sessions and fails this test immediately.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { buildThreadbearTools, type ThreadControl } from '../../src/threadbear-mcp.ts';
import type { ToolDefinition } from '../../src/adapters/codex/tools.ts';
import { droppedOpenLines, endTurnForm, needsFromTool, strayAskFields } from '../../src/needs.ts';

const SELF = '00000000-0000-4000-8000-000000000000';

function stub<T extends object>(): T {
  return new Proxy({}, { get: () => () => undefined }) as T;
}

function buildTools(provider: 'claude' | 'codex', oneReply: boolean): Map<string, ToolDefinition> {
  const defs = buildThreadbearTools(stub<ThreadControl>(), SELF, () => 0, stub(), stub(), stub(), {
    provider,
    oneReply: () => oneReply,
    bulletReplies: () => true,
  }) as unknown as ToolDefinition[];
  return new Map(defs.map((t) => [t.name, t]));
}

function parseWith(def: ToolDefinition, raw: Record<string, unknown>): z.ZodSafeParseResult<unknown> {
  const chosen = def.formFor?.(raw) ?? def;
  const schema = chosen.inputSchema as Record<string, unknown> & { _zod?: unknown };
  const validator = (schema._zod ? schema : z.object(schema as z.ZodRawShape)) as z.ZodType;
  return validator.safeParse(raw);
}

type CompatCase = {
  label: string;
  args: Record<string, unknown>;
};

// Historical and current valid call shapes for every standard Threadbear tool.
// Append new shapes when evolving a tool; never delete a shape a resumed
// session could still send.
const TOOL_COMPAT_MATRIX: Record<string, CompatCase[]> = {
  end_turn: [
    {
      label: 'minimal done turn',
      args: { needs: 'nothing' },
    },
    {
      label: 'legacy bullets summary done',
      args: { needs: 'nothing', summary: ['Fixed the parser', 'Ran unit tests'] },
    },
    {
      label: 'legacy bullets asks with action/why/reply/options/suggested/links',
      args: {
        needs: 'you',
        summary: ['Built the fix and verified locally'],
        asks: [
          {
            action: 'Deploy the fix to production?',
            why: 'All checks passed and staging looks healthy.',
            reply: 'deployed',
            options: ['Deploy', 'Hold off'],
            suggested: 0,
            links: [{ title: 'PR #42', url: 'https://github.com/org/repo/pull/42' }],
          },
        ],
      },
    },
    {
      label: 'legacy bullets ask with historical where field',
      args: {
        needs: 'you',
        summary: ['Added the new toggle'],
        asks: [
          {
            action: 'Check the new toggle',
            why: 'Confirm it matches your preference.',
            where: 'Settings > General',
          },
        ],
      },
    },
    {
      label: 'legacy bullets with pre-13-Nov open field',
      args: {
        needs: 'nothing',
        summary: ['Finished the migration'],
        open: ['Follow up after next deploy'],
      },
    },
    {
      label: 'one-reply headline with structured options ({ label, does }) and links',
      args: {
        headline: 'Ready to merge PR #42',
        needs: 'you',
        asks: [
          {
            question: 'Merge PR #42 to main?',
            options: [
              { label: 'Merge it', does: 'I merge and watch the CI run' },
              { label: 'Wait', does: 'Leave the PR open for another review' },
            ],
            suggested: 0,
            links: [{ title: 'PR #42', url: 'https://github.com/org/repo/pull/42' }],
          },
        ],
      },
    },
    {
      label: 'one-reply done with next, nextPick, nextSuggested, byline, archive, snooze',
      args: {
        headline: 'Audit finished',
        needs: 'nothing',
        next: ['Apply the cleanup', 'Run the full suite'],
        nextPick: 'one',
        nextSuggested: 0,
        byline: 'clean pass, no blockers',
        archive: false,
        snooze: '2h',
      },
    },
    {
      label: 'one-reply with askWhen, waitFor (string and { thread, until }), waitForRuns, findings',
      args: {
        headline: 'Waiting on helper threads and CI',
        needs: 'nothing',
        askWhen: 'jobsEnd',
        waitFor: ['a1b2c3d4', { thread: 'e5f6a7b8', until: 'it reports the benchmark result' }],
        waitForRuns: ['123456', { run: 789012, repo: 'org/repo' }],
        findings: [{ id: 1, outcome: 'fixed', note: 'Handled edge case' }],
      },
    },
    {
      label: 'one-reply with waitForRuns: true and legacy open lines',
      args: {
        headline: 'Pushed to CI',
        needs: 'nothing',
        waitForRuns: true,
        open: ['Check logs once green'],
      },
    },
  ],
  show_options: [
    {
      label: 'legacy single path per option',
      args: {
        title: 'Pick a sidebar layout',
        options: [
          { id: 'A', title: 'Compact', path: '/tmp/a.png', note: 'Tight spacing' },
          { id: 'B', title: 'Airy', path: '/tmp/b.png' },
        ],
      },
    },
    {
      label: 'multi-shot options with marks, url, reference, and recommended',
      args: {
        title: 'Pick a motion flow',
        note: 'Compare idle and active states.',
        recommended: 'B',
        options: [
          {
            id: 'A',
            title: 'Current',
            path: '/tmp/current.png',
            reference: true,
            marks: [{ kind: 'circle', box: [0.1, 0.1, 0.4, 0.4], note: 'Old badge', ink: 'rose' }],
          },
          {
            id: 'B',
            title: 'Proposed',
            url: 'http://localhost:5173',
            shots: [
              {
                path: '/tmp/proposed-1.png',
                title: 'Idle',
                marks: [{ kind: 'highlight', box: [0.2, 0.2, 0.8, 0.5], note: 'Clearer label', ink: 'green' }],
              },
              { path: '/tmp/proposed-2.mp4', title: 'Motion', note: 'Shows transition' },
            ],
          },
        ],
      },
    },
  ],
  update_project: [
    {
      label: 'minimal state update',
      args: { project: 'proj-1', state: 'Shipped v2' },
    },
    {
      label: 'full brief, links, folders, icon update',
      args: {
        project: 'proj-1',
        title: 'Threadbear',
        mikeAsked: true,
        goals: 'Keep it fast',
        state: 'Phase 2A',
        notes: 'Use node 24',
        appendNote: 'Check lint after edits',
        links: [{ title: 'Repo', url: 'https://github.com/org/repo' }],
        addLinks: [{ title: 'Dashboard', url: 'https://dashboard.example.com' }],
        removeLinks: ['https://old.example.com'],
        addFolders: ['/tmp/repo'],
        removeFolders: ['/tmp/old'],
        icon: 'auto',
      },
    },
    {
      label: 'in-place editNotes',
      args: {
        project: 'proj-1',
        editNotes: [{ old: 'old decision', new: 'new decision' }],
      },
    },
    {
      label: 'historical resumed-session parent/parentId/notion fields tolerated',
      args: {
        project: 'proj-1',
        state: 'Active',
        parent: 'legacy-parent',
        parentId: 'legacy-parent-id',
        notion: 'https://notion.so/legacy-board',
      },
    },
  ],
  create_thread: [
    {
      label: 'minimal text only',
      args: { text: 'Investigate the test failure' },
    },
    {
      label: 'full arguments including pool, account, model, effort, permissionMode, runner, nested',
      args: {
        text: 'Run the nightly audit',
        title: 'Nightly audit',
        folder: '/tmp/repo',
        pool: 'claude',
        account: 'claude-1',
        model: 'claude-haiku-5-5',
        effort: 'ultra',
        permissionMode: 'auto',
        why: 'nightly health check',
        runner: 'studio-mac',
        nested: false,
      },
    },
  ],
  update_thread: [
    {
      label: 'self update (omitting threadId and id)',
      args: { title: 'Better title', mikeAsked: true, model: 'gpt-6-luna', effort: 'high' },
    },
    {
      label: 'threadId with nullable resets and snooze/archived',
      args: {
        threadId: 'th-1',
        model: null,
        effort: null,
        pool: null,
        permissionMode: 'ask',
        snooze: '2h',
        archived: false,
      },
    },
    {
      label: 'legacy id alias with pool pin and snooze restart/off',
      args: { id: 'th-1', pool: 'pin', snooze: 'restart', archived: true },
    },
  ],
  schedule_message: [
    {
      label: 'one-off self schedule',
      args: { text: 'Check deploy logs', when: '30m' },
    },
    {
      label: 'recurring cron with timezone and title',
      args: { text: 'Morning sweep', cron: '0 9 * * 1-5', timezone: 'Australia/Perth', title: 'Morning sweep' },
    },
    {
      label: 'target another thread via threadId',
      args: { threadId: 'th-2', text: 'Ping for status', when: 'tomorrow' },
    },
    {
      label: 'target another thread via legacy id alias',
      args: { id: 'th-2', text: 'Ping via id', when: '2h' },
    },
    {
      label: 'new_thread schedule with full options and shell check',
      args: {
        text: 'Triage new issues',
        cron: '@daily',
        new_thread: true,
        folder: '/tmp/repo',
        account: 'claude-1',
        pool: 'claude',
        model: 'claude-haiku-5-5',
        modelFallback: true,
        effort: 'low',
        permissionMode: 'ask',
        star: true,
        runner: 'studio-mac',
        check: 'echo ok',
        checkTimeoutSecs: 30,
      },
    },
  ],
  pin: [
    {
      label: 'file path with show: true',
      args: { path: '/tmp/mockup.html', title: 'Mockup', note: 'Compare layout', show: true },
    },
    {
      label: 'url without show',
      args: { url: 'https://github.com/org/repo/pull/1', title: 'PR #1' },
    },
  ],
  unpin: [
    {
      label: 'remove pin by id',
      args: { id: 'file:/tmp/mockup.html' },
    },
  ],
  add_button: [
    {
      label: 'start a new thread button',
      args: {
        title: 'Run follow-up',
        start: {
          text: 'Finish the migration',
          title: 'Migration follow-up',
          folder: '/tmp/repo',
          account: 'claude-1',
          pool: 'claude',
          model: 'claude-haiku-5-5',
          effort: 'medium',
          permissionMode: 'ask',
          why: 'follow-up cleanup',
        },
      },
    },
    {
      label: 'send to existing thread button',
      args: { title: 'Notify release thread', send: { threadId: 'th-2', text: 'Ready to cut release.' } },
    },
    {
      label: 'open patch panel button',
      args: { title: 'Open Convex', panel: { folder: '/tmp/repo', panel: 'convex' } },
    },
  ],
  show_panel: [
    {
      label: 'minimal panel name',
      args: { panel: 'highlights' },
    },
    {
      label: 'panel with where and reload',
      args: { panel: 'convex', where: 'right', reload: true },
    },
    {
      label: 'panel opened in window',
      args: { panel: 'usage', where: 'window' },
    },
  ],
  move_thread: [
    {
      label: 'move this thread to folder with then',
      args: { folder: '/tmp/other-repo', then: 'Continue running tests there' },
    },
    {
      label: 'move another thread via legacy id alias with account',
      args: { id: 'th-2', folder: '~/repo', account: 'codex-1' },
    },
    {
      label: 'move thread to another runner via threadId',
      args: { threadId: 'th-2', runner: 'studio-mac', folder: '~/repo' },
    },
  ],
  send_message: [
    {
      label: 'using threadId and subject',
      args: { threadId: 'th-2', subject: 'CI update', text: 'All checks passed.' },
    },
    {
      label: 'using legacy id alias without subject',
      args: { id: 'th-2', text: 'All checks passed.' },
    },
  ],
  ask_secret: [
    {
      label: 'minimal label and reason',
      args: { label: 'API key', reason: 'Needed to call the staging API.' },
    },
    {
      label: 'full with placeholder and timeoutMinutes',
      args: { label: 'Cloudflare token', reason: 'Deploy worker.', placeholder: 'cfut_...', timeoutMinutes: 15 },
    },
  ],
  wait_for_app_restart: [
    {
      label: 'no arguments (all optional)',
      args: {},
    },
    {
      label: 'with text and commit',
      args: { text: 'Verify the new sidebar layout', commit: 'abc1234' },
    },
  ],
  // Remaining standard tools so every tool returned by buildThreadbearTools is locked too.
  list_threads: [{ label: 'defaults and filters', args: { include: ['inbox', 'snoozed'], query: 'audit', limit: 20 } }],
  read_thread: [
    { label: 'via threadId', args: { threadId: 'th-1', messages: 10 } },
    { label: 'via legacy id alias', args: { id: 'th-1' } },
  ],
  interrupt_thread: [
    { label: 'via threadId', args: { threadId: 'th-1' } },
    { label: 'via legacy id alias', args: { id: 'th-1' } },
  ],
  delete_thread: [
    { label: 'via threadId', args: { threadId: 'th-1' } },
    { label: 'via legacy id alias', args: { id: 'th-1' } },
  ],
  list_accounts: [{ label: 'empty args', args: {} }],
  list_schedules: [{ label: 'with all flag', args: { all: true } }],
  update_schedule: [
    {
      label: 'update schedule with nullable resets',
      args: { scheduleId: 'sc-1', paused: true, pool: null, model: null, effort: null, check: null },
    },
  ],
  delete_schedule: [{ label: 'by scheduleId', args: { scheduleId: 'sc-1' } }],
  list_projects: [{ label: 'with archived flag', args: { archived: false } }],
  read_project: [{ label: 'by id or title', args: { project: 'Threadbear' } }],
  create_project: [
    {
      label: 'with folders, links, and join',
      args: { title: 'New Project', folders: ['/tmp/repo'], goals: 'Ship', state: 'Starting', notes: 'Notes', links: [{ title: 'Site', url: 'https://example.com' }], join: true },
    },
  ],
  join_project: [
    { label: 'via threadId', args: { project: 'proj-1', threadId: 'th-1' } },
    { label: 'via legacy id alias', args: { project: 'proj-1', id: 'th-1' } },
  ],
  leave_project: [
    { label: 'via threadId', args: { project: 'proj-1', threadId: 'th-1' } },
    { label: 'via legacy id alias', args: { project: 'proj-1', id: 'th-1' } },
  ],
};

test('every standard tool in buildThreadbearTools is covered by the backward-compatibility matrix', () => {
  const claude = buildTools('claude', true);
  const codex = buildTools('codex', true);
  assert.deepEqual([...claude.keys()].sort(), [...codex.keys()].sort(), 'Claude and Codex expose the same standard tools');
  const uncovered = [...claude.keys()].filter((name) => !(name in TOOL_COMPAT_MATRIX));
  assert.deepEqual(uncovered, [], 'add compatibility cases in mcp-compat.test.ts for every new Threadbear tool');
});

for (const provider of ['codex', 'claude'] as const) {
  for (const oneReply of [true, false]) {
    test(`historical and current call shapes validate cleanly (${provider}, oneReply=${oneReply})`, () => {
      const tools = buildTools(provider, oneReply);
      for (const [toolName, cases] of Object.entries(TOOL_COMPAT_MATRIX)) {
        const def = tools.get(toolName);
        assert.ok(def, `missing tool ${toolName} for ${provider} (oneReply=${oneReply})`);
        for (const { label, args } of cases) {
          const parsed = parseWith(def, args);
          assert.equal(
            parsed.success,
            true,
            `${provider} (oneReply=${oneReply}) ${toolName} [${label}] rejected legacy/valid args: ${!parsed.success ? z.prettifyError(parsed.error) : ''}`,
          );
          if (toolName === 'end_turn') {
            assert.deepEqual(strayAskFields(args), [], `${toolName} [${label}] must not trigger strayAskFields`);
          }
        }
      }
    });
  }
}

test('end_turn formFor and needsFromTool preserve legacy bullets, one-reply, where, and open semantics', () => {
  const codexOne = buildTools('codex', true).get('end_turn')!;
  const codexBullets = buildTools('codex', false).get('end_turn')!;
  assert.equal(typeof codexOne.formFor, 'function', 'Codex end_turn must expose formFor for resumed sessions');
  assert.equal(typeof codexBullets.formFor, 'function', 'Codex end_turn must expose formFor for resumed sessions');

  // Legacy bullets ask with `where` is detected as bullets form and preserved by needsFromTool.
  const bulletsWithWhere = {
    needs: 'you',
    summary: ['Added setting'],
    asks: [{ action: 'Check toggle', why: 'Verify layout.', where: 'Settings > General' }],
  };
  assert.equal(endTurnForm(bulletsWithWhere), 'bullets');
  assert.equal(parseWith(codexOne, bulletsWithWhere).success, true);
  const parsedWhere = needsFromTool(bulletsWithWhere);
  assert.equal(parsedWhere?.needs, 'you');
  assert.equal(parsedWhere?.asks?.[0]?.where, 'Settings > General');

  // One-reply ask is detected as oneReply form and accepted when server runs in bullets mode too.
  const oneReplyAsk = {
    headline: 'Pick one',
    needs: 'you',
    asks: [{ question: 'Ship now?', options: [{ label: 'Ship', does: 'Deploy now' }, { label: 'Wait' }], suggested: 0 }],
  };
  assert.equal(endTurnForm(oneReplyAsk), 'oneReply');
  assert.equal(parseWith(codexBullets, oneReplyAsk).success, true);
  const parsedOne = needsFromTool(oneReplyAsk);
  assert.equal(parsedOne?.needs, 'you');
  assert.deepEqual(parsedOne?.asks?.[0]?.options, ['Ship', 'Wait']);
  assert.deepEqual(parsedOne?.asks?.[0]?.optionNotes, ['Deploy now', '']);

  // Pre-13-Nov `open` lines are detected by droppedOpenLines while still accepted by Zod.
  const withOpen = { needs: 'nothing', summary: ['Done'], open: ['Follow up'] };
  assert.equal(droppedOpenLines(withOpen), true);
  assert.equal(parseWith(codexOne, withOpen).success, true);
});
