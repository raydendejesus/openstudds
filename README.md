# OpenStudds

Describe a Roblox game, and an AI builds the map, interface and scripts using your own AI key. Then publish it to your Roblox account or download it as a place file.

OpenStudds is not affiliated with Roblox.

## What it does

- **Builds from plain words.** Ask for a game, then ask for changes.
- **The AI sees its own work.** It gets a picture of the map, or a close-up of one model, and fixes what looks wrong.
- **Real shapes, not just blocks.** The AI models cars, trees, furniture and more from side outlines, smooth cross-sections, spun profiles and pipes, then copies and recolors them. No mesh uploads are needed.
- **Rates itself.** After building, a strict second pass compares what you asked for with what was delivered, scores it against popular games, and fixes the flaws. It stops when it measures up, stops getting better, or reaches your round limit. After later changes it first decides whether a check is needed at all, and then rechecks only what changed unless the change is sweeping. Each round uses more AI credit; untick **Keep improving** to skip it.
- **Play test.** A practice run walks and jumps from the spawn and reports goals that cannot be reached. A checklist shows what the game is still missing.
- **Compare.** Look at popular games like yours (players, likes, descriptions) to see how yours measures up.
- **Shop.** Game passes and developer products, with the purchase code written for you.
- **Safety checks.** Backdoor tricks such as `loadstring` or `require` with a number are blocked from publishing.
- **Show it.** Attach, paste or drop photos, or send a picture of your own 3D view, so the AI sees what you see. It takes its own photos from a player's eye level to check its work.
- **Delete by hand.** Click something in the 3D view and press Delete. The AI is told what you removed and leaves it out. Undo brings it back.
- **Stop any time.** Press Stop, or type "stop" or "stop this job".
- **Big maps.** Ask for any size. Ground wider than one Roblox part (2,048 studs) is laid as tiles, and there is room for 100,000 objects.
- **Your tools.** 3D view (W A S D to fly, E or Space up, Q down, Shift faster, right-drag to look around), script editor, undo and redo, copies, backup files, dark mode.

## Start it

1. Install Node.js 20 or newer from https://nodejs.org.
2. Download this folder.
3. Windows: double-click `Start OpenStudds.bat`. Mac: double-click `Start OpenStudds.command`. If your Mac blocks it, or you use Linux, open a terminal in this folder and run `node server.js`.
4. Your browser opens http://localhost:4747. Keep the other window open while you use it.

## Connect an AI

Choose **Add your AI key**, pick Claude, OpenAI, Gemini or OpenRouter, and paste a key. **Other** works with any service that copies the OpenAI format, including Ollama or LM Studio running on your own computer.

You pay the AI service for what you use. A Claude or ChatGPT subscription does not include API credit. Set a spending limit in your AI account, and change "Most steps per request" in AI settings if you want builds to stop sooner. Models that cannot read pictures still work, but they cannot see the map.

## Connect Roblox

**API key (simpler).** At https://create.roblox.com/dashboard/credentials create an API key under your own account, not a group. Add **universe**, pick your game, and turn on **publish**. To let OpenStudds make new games too, also turn on **write**.

**Sign in with Roblox.** This shows the normal Roblox authorize screen. You first register your own OAuth 2.0 app with Roblox, which needs an ID-verified account. Add `http://localhost:4747/oauth/callback` as a redirect URL, then paste the client ID and secret into OpenStudds. The permissions OpenStudds asks for must match the ones you turned on.

**Neither.** Choose **Download** and open the `.rbxlx` file in Roblox Studio.

Publishing to an existing game replaces everything in it.

## Selling things

Press **Shop**, add your items, then publish. Create each pass or product in the Creator Dashboard, paste its ID into the Shop window, and publish again. Items without an ID show as "coming soon". The AI cannot set IDs, so only you decide where money goes. Test a purchase in Roblox before sharing the game.

## Good to know

- The 3D view and the practice run cover the map only. Scripts are checked but not run, so play the game in Roblox before you share it.
- The safety checks catch common tricks, not every possible one. Read scripts you did not write.
- Keys and games are stored in a `.openstudds` folder in your home folder. Do not share that folder.
- The app only accepts connections from this computer. Do not put it on a public server: anyone who opened it could use your keys.
- `node --test test/app.test.js` runs the automated tests.

## Included work by others

three.js (MIT), Rubik font (SIL Open Font License), and class data from rbx-dom (MIT). Their licenses are in `public/vendor` and `lib`.
