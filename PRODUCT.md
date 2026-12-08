# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: solo developers who let an AI coding agent (Claude Code first) write most of their code and have lost track of what their own repository contains and why. Their job: open a repo they "wrote" last week and understand it again before changing it.

Secondary: team leads and reviewers who receive AI-written changes across a team and need to know what each folder is for before approving work in it.

## Product Purpose

Orient is a local tool that shows a map of a repository where every folder carries a short note (a "card"): what it is and why it exists. The coding agent writes those notes while it works. Orient marks each note out of date when the code under it changes, and says plainly when a folder has no note. Success: a developer can understand an AI-written repo in minutes and trusts what the map says.

## Positioning

The notes come from the agent that wrote the code, at the moment it wrote it, and Orient checks them against the actual files: a note whose code changed is flagged, never silently trusted. Orient never invents a description; undescribed folders are shown as undescribed.

## Operating Context

- Runs on the developer's own machine: `orient open` serves a web UI on 127.0.0.1; nothing is uploaded.
- Agents connect through MCP (`orient mcp`, tool `report`). `orient init --agent claude` writes the config.
- Notes live in the repo as JSON under `.project/cards/`, so they travel with the code in git.
- Screens: Overview, Explorer (tree + note), Inbox (what needs a look), Activity (which agent described what).

## Capabilities and Constraints

- Verified: Claude Code integration. Cursor, Windsurf, Copilot, Aider configs are written but unverified (call them beta).
- Not on npm yet: install is from source (clone, `corepack pnpm install`, build, run).
- Not computed yet: dependencies, line counts, routes, key files. Do not claim them.
- Free; public repo github.com/jeeva-m-21/orient. README says MIT but there is no LICENSE file and no `license` field, so the landing page says "free, code on GitHub", not "open source", until a LICENSE is added.

## Brand Commitments

- Name: Orient. Existing compass mark (`site/favicon.svg`).
- Voice: plain words, one idea per sentence, no jargon on the landing page ("note", "out of date", "not described"; MCP only explained in the FAQ).

## Evidence on Hand

- Real screenshots of the app on a seeded demo repo "shopfront" (`site/assets/*.webp`), captured with `scripts/shots.mjs` from a scratch session.
- No users, customers, testimonials, metrics, or press exist. Never fabricate them.

## Product Principles

1. Honest over impressive: show what is unknown or stale instead of hiding it.
2. The agent explains its own work; the human stays the judge.
3. Local first: the code never leaves the machine.
4. Plain language beats engineering vocabulary.
