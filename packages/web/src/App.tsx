import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { Card } from '@orient/schema';
import { Shell, type ShellView } from './components/layout/Shell.js';
import { RepositoryTree, type TreeNode } from './components/tree/RepositoryTree.js';
import { CardPanel } from './components/card/CardPanel.js';
import { CodeDrawer } from './components/drawer/CodeDrawer.js';
import { CommandPalette, type CommandPaletteItem } from './components/palette/CommandPalette.js';
import { OverviewScreen, type OverviewFinding, type OverviewStats } from './components/screens/OverviewScreen.js';
import { InboxScreen, type InboxItem } from './components/screens/InboxScreen.js';
import { ActivityScreen, type AgentSessionActivity } from './components/screens/ActivityScreen.js';
import { api, agentColor, findNode, listFolders, isUndescribed, type RepoTree, type RepoTreeNode } from './api.js';

const REFRESH_MS = 10_000;

function toTreeNode(node: RepoTreeNode): TreeNode {
  return {
    id: node.id || 'root',
    name: node.name,
    path: node.path,
    isFolder: node.isFolder,
    role: node.role,
    fileCount: node.isFolder ? node.fileCount : undefined,
    status: node.hasCard ? node.status : undefined,
    agentColor: node.agentName ? agentColor(node.agentName) : undefined,
    children: node.children?.map(toTreeNode)
  };
}

function relativeTime(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function languagesOf(root: RepoTreeNode): string[] {
  const byExt: Record<string, string> = {
    ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', py: 'Python',
    go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', rb: 'Ruby', php: 'PHP', cs: 'C#', swift: 'Swift', dart: 'Dart',
    c: 'C', cpp: 'C++', css: 'CSS', scss: 'CSS', html: 'HTML', sql: 'SQL', sh: 'Shell'
  };
  const counts = new Map<string, number>();
  const walk = (n: RepoTreeNode): void => {
    if (!n.isFolder) {
      const lang = byExt[n.name.split('.').pop()?.toLowerCase() ?? ''];
      if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1);
    }
    n.children?.forEach(walk);
  };
  walk(root);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([l]) => l);
}

/** Shown when the selected path has no card yet. */
function NoCardPanel({
  node,
  onOpenFile
}: {
  node: RepoTreeNode | undefined;
  onOpenFile: (path: string) => void;
}): React.JSX.Element {
  const label = node?.path || 'repository root';
  return (
    <div className="bg-surface border border-border rounded-card p-6 space-y-4 font-ui" data-testid="no-card-panel">
      <div>
        <h2 className="font-code text-lg font-semibold text-text">{label}</h2>
        <p className="text-xs font-mono text-text-faint mt-1">
          {node?.isFolder ? `${node.fileCount ?? 0} files` : 'file'} · not described yet
        </p>
      </div>
      <p className="text-sm text-text-muted leading-relaxed">
        No agent has described this {node?.isFolder === false ? 'file' : 'folder'} yet. Ask your coding agent (connected
        with <code className="font-code text-accent">orient init</code>) to explain it with the Orient{' '}
        <code className="font-code">report</code> tool, for example:
      </p>
      <pre className="text-xs font-code bg-surface-2 border border-border rounded-control p-3 whitespace-pre-wrap text-text">
        {`Describe ${label} with the orient report tool: its purpose, its role, and why it exists.`}
      </pre>
      {node && !node.isFolder && (
        <button
          onClick={() => onOpenFile(node.path)}
          className="px-3 py-1.5 text-xs rounded-control border border-border hover:bg-surface-2 text-text"
        >
          View source
        </button>
      )}
    </div>
  );
}

export function App(): React.JSX.Element {
  const [tree, setTree] = useState<RepoTree | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [repoRoot, setRepoRoot] = useState<string>('');

  const [selectedPath, setSelectedPath] = useState<string>('');
  const [currentCard, setCurrentCard] = useState<Card | null | undefined>(undefined);

  const [isFocusMode, setIsFocusMode] = useState<boolean>(false);
  const [focusStepIndex, setFocusStepIndex] = useState<number>(0);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false);
  const [isDarkTheme, setIsDarkTheme] = useState<boolean>(true);
  const [activeView, setActiveView] = useState<ShellView>('overview');

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerPath, setDrawerPath] = useState<string>('');
  const [drawerCode, setDrawerCode] = useState<string>('');

  const selectedRef = useRef(selectedPath);
  selectedRef.current = selectedPath;

  const refresh = useCallback(async (): Promise<void> => {
    if (!api.hasToken()) {
      setLoadError('This page has no session token. Open Orient with `orient open` in your repository and use the URL it prints.');
      return;
    }
    try {
      const [t, c] = await Promise.all([api.tree(), api.cards()]);
      setTree(t);
      setCards(c);
      setLoadError(null);
      const sel = c.find((card) => card.path === selectedRef.current);
      setCurrentCard((prev) => (prev === undefined ? prev : sel ?? null));
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, []);

  // Initial load, periodic refresh (cards can be written by another process), live events.
  useEffect(() => {
    void refresh();
    if (api.hasToken()) {
      api.health().then((h) => setRepoRoot(h.repoRoot), () => undefined);
    }
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    const onFocus = (): void => void refresh();
    window.addEventListener('focus', onFocus);
    let events: EventSource | undefined;
    if (api.hasToken()) {
      events = api.events();
      events.addEventListener('card.updated', onFocus);
      events.addEventListener('report.received', onFocus);
    }
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      events?.close();
    };
  }, [refresh]);

  // Global keybindings: Cmd+K for palette, F for Focus Mode
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      } else if (
        e.key.toLowerCase() === 'f' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)
      ) {
        e.preventDefault();
        setIsFocusMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  const handleToggleTheme = (): void => {
    setIsDarkTheme((prev) => {
      const next = !prev;
      document.documentElement.setAttribute('data-theme', next ? 'dark' : 'light');
      return next;
    });
  };

  const selectPath = useCallback(
    (path: string): void => {
      setSelectedPath(path);
      const known = cards.find((c) => c.path === path);
      setCurrentCard(known ?? null);
      // Fetch the live card (fresh state) in the background.
      api.card(path).then(
        (card) => {
          if (selectedRef.current === path) setCurrentCard(card);
        },
        () => undefined
      );
    },
    [cards]
  );

  const navigate = (path: string): void => {
    selectPath(path);
    setActiveView('explore');
  };

  const handleOpenFileInDrawer = (filePath: string): void => {
    setDrawerPath(filePath);
    setDrawerCode('Loading…');
    setDrawerOpen(true);
    api.code(filePath).then(
      (res) => setDrawerCode(res.content),
      (err: Error) => setDrawerCode(`// Unable to load ${filePath}: ${err.message}`)
    );
  };

  const handleOpenEditor = (p: string): void => {
    if (!repoRoot) return;
    window.location.href = `vscode://file/${repoRoot}/${p}`;
  };

  // ---- Derived views --------------------------------------------------------
  const folders = useMemo(() => (tree ? listFolders(tree) : []), [tree]);
  const topFolders = useMemo(() => (tree?.children ?? []).filter((c) => c.isFolder), [tree]);
  const cardByPath = useMemo(() => new Map(cards.map((c) => [c.path, c])), [cards]);
  const outdatedCards = cards.filter((c) => c.state === 'Outdated');
  const agentNames = [...new Set(cards.map((c) => c.meta.agent?.name).filter((n): n is string => Boolean(n)))];

  const stats: OverviewStats = useMemo(() => {
    const described = folders.filter((f) => f.hasCard);
    return {
      described: described.length,
      fresh: described.filter((f) => f.status === 'Fresh').length,
      outdated: described.filter((f) => f.status === 'Outdated').length,
      unreported: topFolders.filter((f) => !f.hasCard).length
    };
  }, [folders, topFolders]);

  const findings: OverviewFinding[] = [
    ...outdatedCards.map((c) => ({ id: `out:${c.path}`, title: 'Description is outdated', path: c.path || '/', severity: 'warn' as const })),
    ...topFolders
      .filter((f) => !f.hasCard)
      .sort((a, b) => (b.fileCount ?? 0) - (a.fileCount ?? 0))
      .slice(0, 3)
      .map((f) => ({ id: `new:${f.path}`, title: `Not described (${f.fileCount ?? 0} ${f.fileCount === 1 ? 'file' : 'files'})`, path: f.path, severity: 'info' as const }))
  ].slice(0, 5);

  const inboxItems: InboxItem[] = [
    ...outdatedCards.map((c) => ({
      id: `outdated:${c.path}:${c.version}`,
      type: 'outdated' as const,
      path: c.path || '/',
      title: 'Outdated card',
      description: `Files under ${c.path || 'the repository'} changed after ${c.meta.agent?.name ?? 'the author'} described it. The description may no longer be true.`,
      recency: relativeTime(c.meta.updatedAt),
      severity: 'high' as const
    })),
    ...cards
      .filter((c) => isUndescribed(c))
      .map((c) => ({
        id: `empty:${c.path}`,
        type: 'unreported' as const,
        path: c.path || '/',
        title: 'Card has no description',
        description: 'An agent reported this path but did not say what it is for.',
        recency: relativeTime(c.meta.updatedAt),
        severity: 'medium' as const
      })),
    ...topFolders
      .filter((f) => !f.hasCard)
      .map((f) => ({
        id: `unreported:${f.path}`,
        type: 'unreported' as const,
        path: f.path,
        title: 'Folder not described',
        description: `${f.fileCount ?? 0} files with no card. Ask your agent to describe this folder.`,
        recency: '',
        severity: 'low' as const
      }))
  ];

  const agents: AgentSessionActivity[] = agentNames
    .map((name) => {
      const theirs = cards
        .filter((c) => c.meta.agent?.name === name)
        .sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt));
      const latest = theirs[0];
      return {
        agentName: name,
        agentColor: agentColor(name),
        currentTask: latest?.meta.origin?.promptSummary || 'No task summary reported',
        touchedPaths: theirs.slice(0, 6).map((c) => c.path || '/'),
        lastActive: latest ? relativeTime(latest.meta.updatedAt) : ''
      };
    })
    .sort((a, b) => a.lastActive.localeCompare(b.lastActive));

  const latestReport = [...cards].sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt))[0];
  const statusLine = latestReport?.meta.agent
    ? `${latestReport.meta.agent.name} described ${latestReport.path || 'the repository'} · ${relativeTime(latestReport.meta.updatedAt)}`
    : 'No agent reports yet';

  const paletteItems: CommandPaletteItem[] = folders.map((f) => ({
    id: f.path,
    label: f.role ? `${f.path} (${f.role})` : f.path,
    path: f.path,
    type: 'card' as const,
    category: f.hasCard ? 'Described folders' : 'Folders'
  }));

  // Focus mode walks the root, then top-level folders.
  const focusPaths = ['', ...topFolders.map((f) => f.path)];
  useEffect(() => {
    if (isFocusMode) selectPath(focusPaths[focusStepIndex] ?? '');
  }, [isFocusMode, focusStepIndex]);

  const treeData = useMemo((): TreeNode[] => {
    if (!tree) return [];
    const root = toTreeNode(tree);
    if (tree.noiseCount) {
      root.children = [
        ...(root.children ?? []),
        { id: 'noise', name: `${tree.noiseCount} dependency, build & lock files hidden`, path: 'noise', isFolder: true, isNoise: true }
      ];
    }
    return [root];
  }, [tree]);

  const renderCard = (onNext?: () => void): React.JSX.Element =>
    currentCard ? (
      <CardPanel
        key={`${currentCard.path}:${currentCard.version}`}
        card={currentCard}
        onOpenFile={handleOpenFileInDrawer}
        onOpenEditor={repoRoot ? handleOpenEditor : undefined}
        onNextCard={onNext}
      />
    ) : (
      <NoCardPanel node={tree ? findNode(tree, selectedPath) : undefined} onOpenFile={handleOpenFileInDrawer} />
    );

  // ---- Loading / error states ----------------------------------------------
  if (!tree) {
    return (
      <div className="h-screen flex items-center justify-center bg-bg text-text font-ui p-8" data-testid="app-loading">
        <div className="max-w-md text-center space-y-3">
          <h1 className="text-lg font-semibold">Orient</h1>
          <p className="text-sm text-text-muted" data-testid="load-error">
            {loadError ?? 'Mapping repository…'}
          </p>
          {loadError && api.hasToken() && (
            <button onClick={() => void refresh()} className="px-3 py-1.5 text-xs rounded-control bg-accent text-white">
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <Shell
      projectName={tree.name}
      branchName={tree.branch || tree.commit.slice(0, 7)}
      activeAgentsCount={agentNames.length}
      outdatedCount={outdatedCards.length}
      isFocusMode={isFocusMode}
      onToggleFocusMode={() => setIsFocusMode((prev) => !prev)}
      onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
      onToggleTheme={handleToggleTheme}
      isDarkTheme={isDarkTheme}
      activeView={activeView}
      onChangeView={setActiveView}
      activeAgentStatus={statusLine}
    >
      {loadError && (
        <div className="px-4 py-1.5 text-xs bg-status-outdated-bg text-status-outdated-fg" role="status">
          Lost contact with the Orient daemon: {loadError}
        </div>
      )}
      {isFocusMode ? (
        <div className="flex-1 flex flex-col items-center justify-start p-6 overflow-y-auto">
          <div className="w-full max-w-2xl flex items-center justify-between pb-4 mb-2 text-xs font-mono text-text-faint border-b border-border">
            <span>
              FOCUS MODE · STEP {focusStepIndex + 1} OF {focusPaths.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                data-testid="focus-back-btn"
                disabled={focusStepIndex === 0}
                onClick={() => setFocusStepIndex((i) => Math.max(0, i - 1))}
                className="px-2 py-1 rounded bg-surface border border-border disabled:opacity-40"
              >
                Back
              </button>
              <button
                data-testid="focus-next-btn"
                disabled={focusStepIndex >= focusPaths.length - 1}
                onClick={() => setFocusStepIndex((i) => Math.min(focusPaths.length - 1, i + 1))}
                className="px-2 py-1 rounded bg-accent text-white disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
          <div className="w-full max-w-2xl">
            {renderCard(() => setFocusStepIndex((i) => (i + 1) % focusPaths.length))}
          </div>
        </div>
      ) : activeView === 'overview' ? (
        <OverviewScreen
          repoName={tree.name}
          repoCard={cardByPath.get('') ?? null}
          topFolders={topFolders}
          languages={languagesOf(tree)}
          stats={stats}
          findings={findings}
          onNavigateToCard={(p) => navigate(p === '/' ? '' : p)}
          onStartExploring={() => navigate(topFolders[0]?.path ?? '')}
        />
      ) : activeView === 'inbox' ? (
        <InboxScreen items={inboxItems} onReviewPath={(p) => navigate(p === '/' ? '' : p)} />
      ) : activeView === 'activity' ? (
        <ActivityScreen agents={agents} onSelectPath={(p) => navigate(p === '/' ? '' : p)} />
      ) : (
        <div className="flex flex-1 overflow-hidden">
          <div className="w-72 flex-shrink-0">
            <RepositoryTree
              data={treeData}
              selectedPath={selectedPath}
              onSelectNode={(node) => {
                if (node.isNoise) return;
                if (!node.isFolder && !cardByPath.has(node.path)) {
                  setSelectedPath(node.path);
                  setCurrentCard(null);
                  return;
                }
                selectPath(node.path);
              }}
              onOpenEditor={repoRoot ? handleOpenEditor : undefined}
            />
          </div>
          <div className="flex-1 p-6 overflow-y-auto flex justify-center">
            <div className="w-full max-w-3xl">
              {renderCard(() => {
                const idx = folders.findIndex((f) => f.path === selectedPath);
                const next = folders[idx + 1] ?? folders[0];
                if (next) selectPath(next.path);
              })}
            </div>
          </div>
        </div>
      )}

      <CodeDrawer isOpen={drawerOpen} filePath={drawerPath} code={drawerCode} onClose={() => setDrawerOpen(false)} />

      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        items={paletteItems}
        onSelectItem={(item) => {
          if (item.path !== undefined) navigate(item.path);
          setIsCommandPaletteOpen(false);
        }}
        onToggleFocusMode={() => setIsFocusMode((prev) => !prev)}
        onToggleTheme={handleToggleTheme}
      />
    </Shell>
  );
}
