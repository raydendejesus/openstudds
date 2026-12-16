# Tinkerlot

Describe a Roblox game, and an AI builds the map, interface and scripts using your own AI key. Then publish it to your Roblox account or download it as a place file.

Tinkerlot is its own app. It is not connected to studs.gg or Roblox.

## Start it

1. Install Node.js 20 or newer from https://nodejs.org.
2. Unzip this folder.
3. Windows: double-click `Start Tinkerlot.bat`. Mac: double-click `Start Tinkerlot.command`. If your Mac blocks it, or you use Linux, open a terminal in this folder and run `node server.js`.
4. Your browser opens http://localhost:4747. Keep the other window open while you use it.

## Connect an AI

Choose **Add your AI key**, pick Claude, OpenAI, Gemini or OpenRouter, and paste a key. **Other** works with any service that copies the OpenAI format, including Ollama or LM Studio running on your own computer.

You pay the AI service for what you use. A Claude or ChatGPT subscription does not include API credit. Set a spending limit in your AI account, and change "Most steps per request" in AI settings if you want builds to stop sooner.

## Connect Roblox

**API key (simpler).** At https://create.roblox.com/dashboard/credentials create an API key under your own account, not a group. Add **universe**, pick your game, and turn on **publish**. To let Tinkerlot make new games too, also turn on **write**.

**Sign in with Roblox.** This shows the normal Roblox authorize screen. You first register your own OAuth 2.0 app with Roblox, which needs an ID-verified account. Add `http://localhost:4747/oauth/callback` as a redirect URL, then paste the client ID and secret into Tinkerlot. The permissions Tinkerlot asks for must match the ones you turned on.

**Neither.** Choose **Download** and open the `.rbxlx` file in Roblox Studio.

Publishing to an existing game replaces everything in it.

## Good to know

- The 3D view shows the map only. Scripts are checked for typing mistakes but are not run, so play the game in Roblox before you share it.
- Keys and games are stored in a `.tinkerlot` folder in your home folder. Do not share that folder.
- The app only accepts connections from this computer. Do not put it on a public server: anyone who opened it could use your keys.
- `node --test test/` runs the automated tests.

## Included work by others

three.js (MIT), Rubik font (SIL Open Font License), and class data from rbx-dom (MIT). Their licenses are in `public/vendor` and `lib`.
