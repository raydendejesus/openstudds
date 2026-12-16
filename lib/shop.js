// A ready-made, careful shop for Roblox game passes and developer products.
// The money-handling code is written here once rather than by an AI each time.
import { runAction, ToolError } from './project.js';

const ITEMS = 'ReplicatedStorage/ShopItems', REWARDS = 'ServerScriptService/ShopRewards';
const MARK = '-- shop-items: ';

export function shopItems(tree) {
  const first = tree[ITEMS]?.source?.split('\n')[0];
  if (!first?.startsWith(MARK)) return [];
  try { const list = JSON.parse(first.slice(MARK.length)); return Array.isArray(list) ? list : []; } catch { return []; }
}
const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u2028\u2029]+/g, ' ').trim().slice(0, n);
const lua = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

function clean(q, old) {
  const key = String(q?.key || q?.name || '').replace(/[^A-Za-z0-9]/g, '').replace(/^\d+/, '').slice(0, 30);
  if (!key) throw new ToolError('Every shop item needs a name with letters in it');
  const kept = old.find((x) => x.key === key);
  return {
    key, kind: q.kind === 'GamePass' ? 'GamePass' : 'Product', name: text(q.name || key, 50), description: text(q.description, 140),
    price: Math.max(1, Math.min(100000, Math.round(Number(q.price) || 25))), id: Number.isSafeInteger(Number(q.id)) && Number(q.id) > 0 ? Number(q.id) : kept?.id || 0,
  };
}
/** Writes the shop into the game. Only the person can set ids, so the AI's are ignored. */
export function setShop(project, items, { fromPerson = false } = {}) {
  if (!Array.isArray(items) || items.length > 20) throw new ToolError('A shop holds up to 20 items');
  const old = shopItems(project.tree), list = items.map((q) => clean(fromPerson ? q : { ...q, id: 0 }, fromPerson ? [] : old));
  if (new Set(list.map((x) => x.key)).size !== list.length) throw new ToolError('Two shop items have the same name');
  const write = (path, type, source) => runAction(project, 'write_script', { path, type, source });
  write(ITEMS, 'ModuleScript', `${MARK}${JSON.stringify(list)}
-- Made by OpenStudds. Change these with the Shop button. An id of 0 means "not on sale yet".
return {
${list.map((x) => `\t{ key = ${lua(x.key)}, kind = ${lua(x.kind)}, name = ${lua(x.name)}, description = ${lua(x.description)}, price = ${x.price}, id = ${x.id} },`).join('\n')}
}
`);
  write('ServerScriptService/Shop', 'Script', SERVER);
  write('StarterPlayer/StarterPlayerScripts/ShopUI', 'LocalScript', CLIENT);
  if (!project.tree[REWARDS]) write(REWARDS, 'ModuleScript', '-- What each purchase gives: rewards.Key = function(player) ... end\nlocal rewards = {}\n\nreturn rewards\n');
  return list;
}
export const missingRewards = (tree) => shopItems(tree).filter((x) => !new RegExp(`(rewards\\.${x.key}\\b|\\b${x.key}\\s*=|\\["${x.key}"\\])`).test(tree[REWARDS]?.source || '')).map((x) => x.key);

const SERVER = `-- Handles real purchases. Roblox charges the player; this hands out what they bought.
local DataStoreService = game:GetService("DataStoreService")
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local items = require(ReplicatedStorage:WaitForChild("ShopItems"))
local rewards = require(script.Parent:WaitForChild("ShopRewards"))
local gotStore, receipts = pcall(DataStoreService.GetDataStore, DataStoreService, "ShopReceipts")

local passes, products = {}, {}
for _, item in items do
\tif item.id > 0 then
\t\tif item.kind == "GamePass" then passes[item.id] = item else products[item.id] = item end
\tend
end

local function give(item, player): boolean
\tlocal reward = rewards[item.key]
\tif not reward then
\t\twarn("No reward is written for " .. item.key)
\t\treturn false
\tend
\tlocal ok, result = pcall(reward, player)
\tif not ok then warn(result) end
\treturn ok and result ~= false
end

-- Roblox repeats a receipt until it is granted, so each one is remembered and only paid out once.
local working = {}
MarketplaceService.ProcessReceipt = function(info)
\tlocal notYet = Enum.ProductPurchaseDecision.NotProcessedYet
\tlocal item = products[info.ProductId]
\tlocal player = Players:GetPlayerByUserId(info.PlayerId)
\tif not item or not player or not gotStore or working[info.PurchaseId] then return notYet end
\tworking[info.PurchaseId] = true
\tlocal decision = notYet
\tlocal read, done = pcall(receipts.GetAsync, receipts, info.PurchaseId)
\tif read and (done or give(item, player)) then
\t\tif not done then pcall(receipts.SetAsync, receipts, info.PurchaseId, true) end
\t\tdecision = Enum.ProductPurchaseDecision.PurchaseGranted
\tend
\tworking[info.PurchaseId] = nil
\treturn decision
end

local function givePasses(player)
\tfor id, item in passes do
\t\tlocal ok, owns = pcall(MarketplaceService.UserOwnsGamePassAsync, MarketplaceService, player.UserId, id)
\t\tif ok and owns then give(item, player) end
\tend
end
Players.PlayerAdded:Connect(givePasses)
for _, player in Players:GetPlayers() do
\ttask.spawn(givePasses, player)
end
MarketplaceService.PromptGamePassPurchaseFinished:Connect(function(player, id, bought)
\tif bought and passes[id] then give(passes[id], player) end
end)
`;

const CLIENT = `-- The shop button and list.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local items = require(ReplicatedStorage:WaitForChild("ShopItems"))
local player = Players.LocalPlayer

local gui = Instance.new("ScreenGui")
gui.Name = "ShopGui"
gui.ResetOnSpawn = false
gui.Parent = player:WaitForChild("PlayerGui")

local function button(parent, text)
\tlocal b = Instance.new("TextButton")
\tb.Text = text
\tb.TextScaled = true
\tb.BackgroundColor3 = Color3.fromRGB(255, 201, 60)
\tb.TextColor3 = Color3.fromRGB(27, 42, 73)
\tb.Font = Enum.Font.GothamBold
\tb.Parent = parent
\tInstance.new("UICorner").Parent = b
\treturn b
end

local open = button(gui, "Shop")
open.AnchorPoint = Vector2.new(1, 0.5)
open.Position = UDim2.fromScale(0.98, 0.5)
open.Size = UDim2.fromScale(0.11, 0.07)

local panel = Instance.new("ScrollingFrame")
panel.AnchorPoint = Vector2.new(0.5, 0.5)
panel.Position = UDim2.fromScale(0.5, 0.5)
panel.Size = UDim2.fromScale(0.5, 0.6)
panel.BackgroundColor3 = Color3.fromRGB(27, 42, 73)
panel.AutomaticCanvasSize = Enum.AutomaticSize.Y
panel.CanvasSize = UDim2.new()
panel.Visible = false
panel.Parent = gui
local layout = Instance.new("UIListLayout")
layout.Padding = UDim.new(0, 8)
layout.HorizontalAlignment = Enum.HorizontalAlignment.Center
layout.Parent = panel

for _, item in items do
\tlocal b = button(panel, item.name .. "  -  coming soon")
\tb.Size = UDim2.new(0.94, 0, 0, 56)
\tif item.id > 0 then
\t\tlocal pass = item.kind == "GamePass"
\t\ttask.spawn(function()
\t\t\tlocal ok, info = pcall(MarketplaceService.GetProductInfo, MarketplaceService, item.id, if pass then Enum.InfoType.GamePass else Enum.InfoType.Product)
\t\t\tb.Text = if ok and info.PriceInRobux then item.name .. "  -  R$" .. info.PriceInRobux else item.name
\t\tend)
\t\tb.Activated:Connect(function()
\t\t\tif pass then
\t\t\t\tMarketplaceService:PromptGamePassPurchase(player, item.id)
\t\t\telse
\t\t\t\tMarketplaceService:PromptProductPurchase(player, item.id)
\t\t\tend
\t\tend)
\tend
end

open.Activated:Connect(function()
\tpanel.Visible = not panel.Visible
end)
`;
