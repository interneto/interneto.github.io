import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import mdx from '@astrojs/mdx';

export default defineConfig({
  site: 'https://interneto.github.io',
  base: '/',
  output: 'static',
  trailingSlash: 'always',
  integrations: [sitemap(), mdx()],
  redirects: {
    '/toolbox-installer': '/toolbox/',
    // Routes renamed: posts/post -> blog (listing + articles).
    '/posts': '/blog/',
    '/post/[...slug]': '/blog/[...slug]',
    // Removed articles: old links land on the blog index.
    '/blog/what-is-info': '/blog/',
    '/blog/streaming-platforms': '/blog/',
    '/post/what-is-info': '/blog/',
    '/post/streaming-platforms': '/blog/',
    // Compatibility tables merged into their installer page as a view toggle.
    '/toolbox/desktop-os-compatibility': '/toolbox/desktop/#compat',
    '/toolbox-installer/desktop-os-compatibility': '/toolbox/desktop/#compat',
    '/toolbox/mobile-os-compatibility': '/toolbox/mobile/#compat',
    '/toolbox-installer/mobile-os-compatibility': '/toolbox/mobile/#compat',
    '/toolbox/browser-extensions-compatibility': '/toolbox/browser/#compat',
    '/toolbox-installer/browser-extensions-compatibility': '/toolbox/browser/#compat',
    '/toolbox/vscode-extensions-compatibility': '/toolbox/vscode/#compat',
    '/toolbox-installer/vscode-extensions-compatibility': '/toolbox/vscode/#compat',
    '/toolbox/lib-compatibility': '/toolbox/lib/#compat',
    '/toolbox-installer/lib-compatibility': '/toolbox/lib/#compat',
    '/toolbox/agents-compatibility': '/toolbox/agent-extensions/#compat',
    '/toolbox-installer/agents-compatibility': '/toolbox/agent-extensions/#compat',
    '/toolbox/os-compatibility': '/toolbox/os/#compat',
    '/toolbox-installer/os-compatibility': '/toolbox/os/#compat',
    // Renamed: AI Agents (installed AI agents themselves) -> Agent Extensions
    // (what you add to an agent like Claude Code/Codex/Copilot).
    '/toolbox/agents': '/toolbox/agent-extensions/',
    '/toolbox-installer/agents': '/toolbox/agent-extensions/',
  },
  vite: {
    optimizeDeps: {
      exclude: ['d3'],
    },
  },
  build: {
    format: 'directory',
  },
});
