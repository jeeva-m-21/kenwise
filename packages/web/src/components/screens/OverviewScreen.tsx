import React from 'react';
import { Compass, Play, Terminal, AlertCircle, CheckCircle2, Copy, Check, ArrowRight, Folder } from 'lucide-react';
import type { Card } from '@orient/schema';
import type { RepoTreeNode } from '../../api.js';

export interface OverviewStats {
  /** Folders that have a card. */
  described: number;
  fresh: number;
  outdated: number;
  /** Folders with no card at all. */
  unreported: number;
}

export interface OverviewFinding {
  id: string;
  title: string;
  path: string;
  severity: 'warn' | 'info';
}

export interface OverviewScreenProps {
  repoName: string;
  repoCard: Card | null;
  topFolders: RepoTreeNode[];
  languages: string[];
  stats: OverviewStats;
  findings: OverviewFinding[];
  onNavigateToCard: (path: string) => void;
  onStartExploring: () => void;
  className?: string;
}

const SETUP_STEPS = [
  { label: 'Connect your coding agent', cmd: 'orient init' },
  { label: 'Check card freshness in CI', cmd: 'orient ci' }
];

export function OverviewScreen({
  repoName,
  repoCard,
  topFolders,
  languages,
  stats,
  findings,
  onNavigateToCard,
  onStartExploring,
  className = ''
}: OverviewScreenProps): React.JSX.Element {
  const [copiedCmd, setCopiedCmd] = React.useState<string | null>(null);

  const handleCopy = (cmd: string): void => {
    void navigator.clipboard?.writeText(cmd);
    setCopiedCmd(cmd);
    setTimeout(() => setCopiedCmd(null), 2000);
  };

  const totalFolders = stats.described + stats.unreported;
  const pct = (n: number): number => (totalFolders === 0 ? 0 : Math.round((n / totalFolders) * 100));
  const nothingReported = stats.described === 0;

  return (
    <div className={`flex-1 overflow-y-auto p-8 space-y-8 max-w-5xl mx-auto font-ui ${className}`} data-testid="overview-screen">
      {/* 1. Repo Hero Card */}
      <div className="bg-surface border border-border rounded-card p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-control bg-accent/10 text-accent">
              <Compass className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-text tracking-tight">{repoName}</h1>
              <p className="text-xs font-mono text-text-muted">Repository overview</p>
            </div>
          </div>
          <button
            onClick={onStartExploring}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-control bg-accent hover:bg-accent/90 text-white font-medium text-xs active:scale-[0.98] transition-all shadow-xs"
            data-testid="start-here-btn"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Start exploring
          </button>
        </div>

        <p className="text-sm text-text-muted leading-relaxed font-ui" data-testid="repo-purpose">
          {repoCard?.authored.purpose ||
            'No agent has described this repository as a whole yet. Folder descriptions appear below as agents report them.'}
        </p>

        {languages.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/50">
            <span className="text-xs font-mono text-text-faint mr-2">Languages:</span>
            {languages.map((item) => (
              <span
                key={item}
                className="px-2.5 py-0.5 rounded-control font-code text-xs font-medium bg-surface-2 border border-border text-text-muted"
              >
                {item}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 2. First-run guidance */}
      {nothingReported && (
        <div className="bg-surface border border-accent/40 rounded-card p-5 space-y-3" data-testid="setup-guide">
          <h3 className="text-sm font-semibold text-text flex items-center gap-2">
            <Terminal className="w-4 h-4 text-accent" /> Get your first cards
          </h3>
          <p className="text-xs text-text-muted leading-relaxed">
            Orient does not guess what your code does. Your coding agent describes each folder through the Orient MCP
            server, and Orient keeps those descriptions honest by marking them outdated when the code changes. Run this in
            the repository, then ask your agent to <em>describe each top-level folder with the Orient report tool</em>.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {SETUP_STEPS.map(({ label, cmd }) => (
              <button
                key={cmd}
                onClick={() => handleCopy(cmd)}
                className="flex items-center justify-between p-2.5 rounded-control bg-surface-2/60 hover:bg-surface-2 border border-border text-left transition-colors group"
              >
                <span>
                  <span className="text-[11px] text-text-faint block">{label}</span>
                  <span className="font-code text-xs text-text font-medium">{cmd}</span>
                </span>
                {copiedCmd === cmd ? (
                  <Check className="w-3.5 h-3.5 text-status-fresh-fg" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-text-faint group-hover:text-text" />
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 3. Coverage & Findings */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-surface border border-border rounded-card p-5 space-y-3" data-testid="coverage-summary">
          <h3 className="text-xs font-mono uppercase tracking-wider text-text-faint flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-status-fresh-fg" /> Folder coverage
          </h3>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold font-code text-text">{pct(stats.fresh)}%</span>
            <span className="text-xs font-mono text-status-fresh-fg">DESCRIBED &amp; FRESH</span>
          </div>
          <div className="w-full bg-surface-2 h-2 rounded-full overflow-hidden flex">
            <div className="bg-status-fresh-fg h-full" style={{ width: `${pct(stats.fresh)}%` }} />
            <div className="bg-status-outdated-fg h-full" style={{ width: `${pct(stats.outdated)}%` }} />
          </div>
          <div className="flex justify-between text-xs font-mono text-text-faint pt-1">
            <span>{stats.fresh} fresh</span>
            <span>{stats.outdated} outdated</span>
            <span>{stats.unreported} not described</span>
          </div>
        </div>

        <div className="bg-surface border border-border rounded-card p-5 space-y-3">
          <h3 className="text-xs font-mono uppercase tracking-wider text-text-faint flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 text-status-drifted-fg" /> Needs attention
          </h3>
          {findings.length === 0 ? (
            <p className="text-xs text-text-muted">Nothing needs attention right now.</p>
          ) : (
            <div className="space-y-2">
              {findings.map((finding) => (
                <button
                  key={finding.id}
                  onClick={() => onNavigateToCard(finding.path)}
                  className="w-full flex items-center justify-between p-2 rounded-control bg-surface-2/40 hover:bg-surface-2 border border-border/40 hover:border-border text-left transition-colors text-xs"
                >
                  <span className="flex items-center gap-2">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${finding.severity === 'warn' ? 'bg-status-outdated-fg' : 'bg-accent'}`}
                    />
                    <span className="text-text font-medium">{finding.title}</span>
                  </span>
                  <span className="flex items-center gap-1 text-accent font-code font-medium">
                    <span>{finding.path}</span>
                    <ArrowRight className="w-3 h-3" />
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 4. Top-level folders */}
      {topFolders.length > 0 && (
        <div className="bg-surface border border-border rounded-card p-5 space-y-3" data-testid="top-folders">
          <h3 className="text-xs font-mono uppercase tracking-wider text-text-faint">Top-level folders</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {topFolders.map((f) => (
              <button
                key={f.path}
                onClick={() => onNavigateToCard(f.path)}
                className="flex items-center justify-between p-2.5 rounded-control bg-surface-2/40 hover:bg-surface-2 border border-border/40 hover:border-border text-left text-xs transition-colors"
              >
                <span className="flex items-center gap-2 font-code text-text">
                  <Folder className="w-3.5 h-3.5 text-accent" /> {f.name}
                </span>
                <span className="font-mono text-text-faint">
                  {f.fileCount ?? 0} {f.fileCount === 1 ? 'file' : 'files'} · {f.hasCard ? f.status : 'not described'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
