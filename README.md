# Astro Starter Kit: Basics

```sh
npm create astro@latest -- --template basics
```

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
│   └── favicon.svg
├── src
│   ├── assets
│   │   └── astro.svg
│   ├── components
│   │   └── Welcome.astro
│   ├── layouts
│   │   └── Layout.astro
│   └── pages
│       └── index.astro
└── package.json
```

To learn more about the folder structure of an Astro project, refer to [our guide on project structure](https://docs.astro.build/en/basics/project-structure/).

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Builds the assistant and starts Astro at `localhost:4321` |
| `npm run build`           | Builds the assistant and site to `./dist/`       |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## Voice assistant

The assistant is a separate Vite app served by SpaceyFocus at `/assistant/index.html`.
Run `npm run dev` from the repository root to build the assistant and open the Astro site.
For assistant-only development with Vite hot reload, run `npm run dev` from `apps/voice-assistant`.

## Deploy to Cloudflare Pages

Connect the GitHub repository to Cloudflare Pages and use these build settings:

| Setting | Value |
| :--- | :--- |
| Root directory | `/` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Environment variable | `NODE_VERSION=22.23.4` or newer |

Use `npm run build` for deployment, not `npm run dev`; the dev command starts a local server and does not create the deployable site.

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).
