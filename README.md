# Interneto

Interneto website built with Astro.

## Requirements

- Node.js 22.23.4 or newer
- Recommended for local development: Node.js 24 LTS
- Package manager: pnpm 11, run from native Windows or Linux/macOS, not WSL (see [AGENTS.md](./AGENTS.md))

Astro 7.4 needs Node 22.23.4 or higher for local development and builds. For longer-lived local development, use Node 24 LTS.

## Project

Interneto is a web platform for resource discovery and curation, with core sections for:

- content categories
- link map
- package and compatibility toolbox
- posts and documentation

The site is designed around static content and a fast browsing experience on desktop and mobile.

See [MANIFESTO.md](./MANIFESTO.md) for the editorial and curation principles behind what gets included, the AgenticHub central roadmap (AgenticHub/workspaces-dashboard/working/ROADMAP.md) for planned work, and [docs/CHANGELOG.md](./docs/CHANGELOG.md) for the change history.

## Stack

- Astro 7
- TypeScript
- Section-based modular CSS
- D3.js for specific visualizations/interactions
- Content managed with Astro Content Collections (Content Layer API)

## Architecture

- `src/pages/`: site routes and pages
- `src/components/`: reusable UI components
- `src/layouts/`: shared base layouts
- `src/content/`: editorial content (docs and posts)
- `src/content.config.ts`: collection and schema definitions
- `public/`: static assets and serialized data
- `public/styles/`: global styles and page/module styles

## Content and Data

- Content collections for docs and posts
- Supporting JSON/CSV sources for directories, compatibility, and listings
- Internal scripts for data conversion and maintenance

## License

© 2021–2026 David7ce and Interneto contributors. **Source-available, not open source**, under the
[PolyForm Strict License 1.0.0](./LICENSE): read it and use it, but do not publish copies or modified
versions, or make money from it.

Issues and pull requests are welcome: [CONTRIBUTING.md](./CONTRIBUTING.md) gives the permission they
need, and explains the earlier terms. Logos, icons, trademarks, and the titles and descriptions of
linked sites belong to their owners. Third-party code keeps its own license, see
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## Site Goal

Centralize useful resources in a navigable, maintainable, and scalable format, prioritizing clarity and quick access.

