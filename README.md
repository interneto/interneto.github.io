# Interneto

Interneto website built with Astro.

## Requirements

- Node.js 22.12.0 or newer
- Recommended for local development: Node.js 24 LTS
- Package manager: pnpm 11, run from native Windows or Linux/macOS, not WSL (see [AGENTS.md](./AGENTS.md))

Astro 6 does not support Node 20, so local development and builds must run on Node 22.12.0 or higher. For longer-lived local development, use Node 24 LTS.

## Project

Interneto is a web platform for resource discovery and curation, with core sections for:

- content categories
- link map
- package and compatibility toolbox
- posts and documentation

The site is designed around static content and a fast browsing experience on desktop and mobile.

See [MANIFESTO.md](./MANIFESTO.md) for the editorial and curation principles behind what gets included, the AgenticHub central roadmap (AgenticHub/workspace-panel/working/ROADMAP.md) for planned work, and [docs/CHANGELOG.md](./docs/CHANGELOG.md) for the change history.

## Stack

- Astro 6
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

© 2021–2026 David7ce and Interneto contributors.

- **Code**, including scripts, styles and the package catalogs in `public/pkgs/`: [MIT](./LICENSE).
- **Content**: our own posts and documentation, the category structure, and the selection and
  arrangement of links: [CC BY-SA 4.0](./LICENSE-CONTENT). Credit "Interneto" with a link to
  <https://interneto.github.io/>, and share adaptations under the same license.
- **Not covered**: logos, icons, images, trademarks, quotations, and the titles and descriptions of
  linked sites. They belong to their owners and are used to identify them. Third-party code keeps
  its own license, see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## Site Goal

Centralize useful resources in a navigable, maintainable, and scalable format, prioritizing clarity and quick access.

