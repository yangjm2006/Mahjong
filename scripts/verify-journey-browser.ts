// Exercise the built client and the real API with a disposable SQLite database.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CHAT_PAGE_SIZE } from "../shared/chat.ts";
import { AVATARS } from "../shared/avatars.ts";
import { avatarPNG } from "../tests/avatar-fixture.ts";
import { fixture } from "../tests/social-fixture.ts";

const moduleName = process.env.PLAYWRIGHT_MODULE ?? "playwright";
const browserName = process.env.JOURNEY_BROWSER ?? "chromium";
assert(browserName === "chromium" || browserName === "webkit");
const engine = (await import(moduleName))[browserName];
const touch = process.env.JOURNEY_TOUCH === "1";
const staticDir = resolve(process.env.STATIC_DIR ?? "dist");
assert(existsSync(join(staticDir, "index.html")), "先执行 pnpm build");
const reportDir = resolve(
  process.env.REPORT_DIR ?? mkdtempSync(join(tmpdir(), "mj-journey-")),
);
mkdirSync(reportDir, { recursive: true });
const host = "127.0.0.1";
const probe = createServer().listen(0, host);
await once(probe, "listening");
const address = probe.address();
assert(address && typeof address === "object");
const port = String(address.port);
const origin = "http://" + host + ":" + port;
await new Promise<void>((done) => probe.close(() => done()));
const browser = await engine.launch({
  ...(browserName === "chromium" ? { channel: "chrome" } : {}),
  headless: true,
});
const context = await browser.newContext({ locale: "zh-CN", hasTouch: touch });
const page = await context.newPage();
page.setDefaultTimeout(12000);
const accounts = await fixture(undefined, Date.now());
await accounts.social.updateProfile(accounts.ctx(1), {
  expectedProfileVersion: (await accounts.social.profile(accounts.ctx(1)))
    .profileVersion,
  displayName: "竹间听雨",
  avatarId: "bamboo",
});
await accounts.store.close();
let server: ChildProcess | undefined;
let serverOutput = "";
async function start() {
  server = spawn(
    process.execPath,
    ["--import", "tsx", "backend/src/server.ts"],
    {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "test",
        FAST_TEST: "1",
        HOST: host,
        PORT: port,
        PUBLIC_ORIGIN: origin,
        STATIC_DIR: staticDir,
        DATABASE_URL: "",
        SQLITE_PATH: accounts.path,
        EMAIL_VERIFICATION_ENABLED: "false",
        AUTH_ENABLED: "true",
        SESSION_SECRET: accounts.auth.config.requestSecret,
        MAIL_ENVIRONMENT: "preview",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  server.stdout!.on("data", (b) => (serverOutput += b));
  server.stderr!.on("data", (b) => (serverOutput += b));
  for (let i = 0; i < 200; ++i) {
    if (server.exitCode !== null) break;
    if (
      await fetch(origin + "/healthz").then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await delay(50);
  }
  throw Error(serverOutput.slice(-2000));
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const exit = once(server, "exit");
  server.kill("SIGTERM");
  await exit;
}
const failures: string[] = [];
const steps: string[] = [];
const threeAssets = new Set<string>();
const snapshots: Array<{
  page: string;
  width: number;
  height: number;
  contentHeight: number;
}> = [];
function checked(label: string) {
  console.log("✓", label);
  steps.push(label);
}
page.on("pageerror", (e: Error) => failures.push(e.stack ?? e.message));
page.on("request", (req: { url(): string }) => {
  const asset = new URL(req.url()).pathname.match(
    /\/assets\/(three-core|three-webgl|Table3D)-[^/]+\.js$/,
  );
  if (asset) threeAssets.add(asset[1]);
});
const button = (name: string) =>
  page.getByRole("button", { name, exact: true });
const click = (name: string) => button(name).click();
const wait = (selector: string) =>
  page.locator(selector).first().waitFor({ state: "visible" });
const roomCode = () => page.locator(".room-invite strong").innerText();
async function snapshot(stage: string, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
  });
  const { scrollWidth, scrollHeight } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
  }));
  const name = stage + "-" + width;
  await page.screenshot({
    path: join(reportDir, name + ".png"),
    fullPage: true,
    animations: "disabled",
  });
  snapshots.push({ page: stage, width, height, contentHeight: scrollHeight });
  assert(
    scrollWidth <= width + 1,
    name + " 横向溢出 " + (scrollWidth - width) + "px",
  );
  if (stage === "room" || stage === "game") {
    const bots = page.locator('main .profile-avatar[alt$="尾假想妖"]:visible');
    assert.equal(await bots.count(), 3, name + " 应显示三位假想妖的头像");
  }
  if (stage === "room" || stage === "empty") {
    const box = await button("开局").boundingBox();
    assert(
      box && box.y + box.height <= height,
      name + " 开局按钮超出首屏 " + JSON.stringify(box),
    );
  }
}
async function restartAt(selector: string) {
  const inGame = selector === ".hand-panel";
  const connected = inGame
    ? ".topline-status .status-dot.on"
    : '.status-dot[aria-label="已连接"]';
  const disconnected = inGame
    ? page.locator(".topline-status").filter({ hasText: "重连中" }).waitFor()
    : wait(".connection-notice");
  await stop();
  await disconnected;
  if (inGame) assert(await button("交给假想妖托管").isDisabled());
  const restored = page.waitForResponse(/\/api\/v2\/rooms\/[^/]+$/);
  await start();
  await restored;
  await wait(connected);
  await page.locator(".connection-notice").waitFor({ state: "hidden" });
  await delay(300);
  await wait(selector);
}

async function checkFriends() {
  async function client(i: number) {
    const profile = await browser.newContext({
      locale: "zh-CN",
      hasTouch: touch,
      viewport: { width: 390, height: 844 },
    });
    // Cookies belong to synthetic accounts in this script's own test DB.
    await profile.addCookies([
      {
        name: "mj_session",
        value: accounts.users[i].token,
        url: origin,
        httpOnly: true,
      },
    ]);
    const tab = await profile.newPage();
    tab.setDefaultTimeout(10000);
    tab.on("pageerror", (e: Error) => failures.push(e.stack ?? e.message));
    await tab.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: undefined });
      Object.defineProperty(navigator, "share", { value: undefined });
    });
    const click = (name: string) =>
      tab.getByRole("button", { name, exact: true }).click();
    const pending = () =>
      tab
        .locator(".social-tabs")
        .getByText(/待处理.*1/)
        .click();
    const code = () => tab.locator(".room-invite strong").innerText();
    return { tab, click, pending, code, close: () => profile.close() };
  }
  // These two strangers only know the room code. Keep both profiles open
  // while the relationship changes to exercise the live updates.
  const host = await client(2),
    peer = await client(3);
  try {
    await Promise.all([host.tab.goto(origin), peer.tab.goto(origin)]);
    await host.click("排行榜");
    const standings = host.tab.locator(".board-table tbody tr");
    await host.click("查看用户3的主页");
    await host.tab.locator(".player-contact").getByText("添加好友").waitFor();
    assert.equal(await standings.count(), 4);
    await host.tab.keyboard.press("Escape");
    await host.click("好友榜");
    await host.tab.getByText("好友榜上暂时只有你。").waitFor();
    assert.equal(await standings.count(), 1);
    await host.click("首页");
    await host.click("点灯开桌");
    await peer.tab.getByLabel("房间邀请码").fill(await host.code());
    await peer.click("入座");
    for (const observer of [host, peer]) {
      await observer.tab.locator(".seat-card .profile-trigger").click();
      await observer.tab
        .locator(".player-contact")
        .filter({ hasText: "添加好友" })
        .waitFor();
      assert.equal(
        await observer.tab.locator(".player-banner").getByText(/UID/).count(),
        0,
      );
    }
    await host.tab.screenshot({ path: join(reportDir, "profile-add.png") });
    await host.click("添加好友");
    await host.tab
      .locator(".player-contact:disabled")
      .filter({ hasText: "已申请" })
      .waitFor();
    await peer.click("同意申请");
    for (const observer of [host, peer]) await observer.click("私聊");
    const text = "很高兴和你同桌！";
    await host.tab.getByLabel("私聊消息").fill(text);
    await host.click("发送");
    await peer.tab
      .locator(".profile-thread .chat-bubble")
      .getByText(text, { exact: true })
      .waitFor();
    await peer.tab.locator(".profile-thread .chat-emote-toggle").click();
    await peer.click("发送表情：招手");
    await host.tab
      .locator(".profile-thread .chat-emote svg[aria-label=招手]")
      .waitFor();
    await host.tab.screenshot({ path: join(reportDir, "profile-chat.png") });
    for (const [width, height] of [
      [320, 640],
      [667, 375],
      [1024, 768],
    ]) {
      await host.tab.setViewportSize({ width, height });
      await host.click("小狐狸表情");
      const thread = host.tab.locator(".profile-thread");
      await thread.locator(".chat-emote-picker").waitFor();
      assert(
        await thread.evaluate(
          (el: HTMLElement) =>
            el.scrollHeight <= el.clientHeight + 1 &&
            el.scrollWidth <= el.clientWidth + 1,
        ),
      );
      assert((await host.tab.locator(".player-bar").boundingBox())!.y >= 0);
      await host.click("小狐狸表情");
    }
    await host.tab.setViewportSize({ width: 390, height: 844 });
    await host.click("返回玩家主页");
    await host.tab
      .locator(".player-contact")
      .filter({ hasText: "私聊" })
      .waitFor();
    await host.tab.screenshot({ path: join(reportDir, "profile-friend.png") });
    await host.click("关闭玩家主页");
    assert.equal(await host.code(), await peer.code());
    checked(
      "非好友同桌从主页申请、同意，双方按钮实时切换到私聊并收发文字和表情",
    );
    await host.click("排行榜");
    await host.click("好友榜");
    await host.tab
      .locator('table[aria-label="好友排行榜"] .board-me')
      .waitFor();
    assert.equal(await standings.count(), 2);
    await host.click("定位到我");
    await host.tab.locator(".board-me .profile-trigger:focus").waitFor();
    await host.click("查看用户3的主页");
    await host.click("私聊");
    await host.tab.getByLabel("私聊消息").waitFor();
    await host.click("关闭玩家主页");
    await host.tab.locator('table[aria-label="好友排行榜"]').waitFor();
    await host.click("牌桌");
    assert.equal(await host.code(), await peer.code());
    checked("全服榜查看主页，好友榜随关系更新，定位本人并从好友头像进入私聊");
  } finally {
    await Promise.all([host.close(), peer.close()]);
  }
  const a = await client(0),
    b = await client(1);
  try {
    await a.tab.goto(origin);
    await a.click("个人信息");
    await a.click("编辑资料");
    const picker = a.tab.getByRole("group", { name: "选一个头像" });
    const preview = a.tab.locator(".profile-head img");
    for (const choice of AVATARS) {
      const option = picker.getByRole("button", {
        name: choice.name,
        exact: true,
      });
      await option.click();
      assert.equal(await option.getAttribute("aria-pressed"), "true");
      assert.equal(
        await preview.getAttribute("src"),
        `/avatars/${choice.id}.svg`,
      );
      await preview.evaluate((img: HTMLImageElement) => img.decode());
    }
    for (const width of [320, 390, 1366]) {
      await a.tab.setViewportSize({ width, height: 844 });
      assert(
        await picker.evaluate(
          (el: HTMLElement) => el.scrollWidth <= el.clientWidth,
        ),
      );
      await picker.screenshot({
        path: join(reportDir, "avatars-" + width + ".png"),
      });
    }
    await a.tab.setViewportSize({ width: 390, height: 844 });
    await a.click("白鹤");
    await a.click("保存");
    await a.tab
      .locator('.account-entry img[src="/avatars/crane.svg"]')
      .waitFor();
    await a.click("编辑资料");
    await a.click("青竹");
    await a.click("取消");
    assert.equal(await preview.getAttribute("src"), "/avatars/crane.svg");
    checked("十二款玩家头像逐一预览，保存白鹤后取消改选仍保留白鹤");
    await a.click("编辑资料");
    const name = a.tab.locator(".profile-editor input");
    const nickname = "雪夜里的一盏灯🀄";
    await name.fill(nickname);
    await a.click("上传照片");
    await a.tab.getByLabel("选择头像照片").setInputFiles({
      name: "fixture.png",
      mimeType: "image/png",
      buffer: avatarPNG(12),
    });
    await a.click("用这张做头像");
    assert.equal(await name.inputValue(), nickname);
    await a.click("保存");
    await a.tab
      .locator(".identity-name")
      .filter({ hasText: nickname })
      .waitFor();
    const avatar = a.tab.locator(".account-entry img");
    await avatar.evaluate((img: HTMLImageElement) => img.decode());
    assert.match(await avatar.getAttribute("src"), /avatars\/upload_/);
    await a.click("编辑资料");
    assert(await name.isDisabled());
    await a.click("明月");
    await a.click("我的照片");
    assert.equal(
      await preview.getAttribute("src"),
      await avatar.getAttribute("src"),
    );
    await a.click("取消");
    checked("正式账号本机裁剪并上传头像，保留未提交的昵称，改名冷却生效");
    await a.click("编辑资料");
    await a.click("白鹤");
    await a.click("保存");
    await a.tab
      .locator('.account-entry img[src="/avatars/crane.svg"]')
      .waitFor();
    await a.tab.locator(".honor-preview").click();
    await a.click("已获得");
    assert.equal(await a.tab.locator(".honor-grid article").count(), 1);
    await a.click("佩戴点灯人");
    await a.tab
      .locator(".account-entry .title-badge")
      .getByText("点灯人")
      .waitFor();
    await a.click("全部");
    for (const [width, height] of [
      [320, 640],
      [1280, 900],
      [390, 844],
    ]) {
      await a.tab.setViewportSize({ width, height });
      await a.tab.evaluate(() => window.scrollTo(0, 0));
      assert(
        await a.tab.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      );
      await a.tab.screenshot({
        path: join(reportDir, "honors-" + width + ".png"),
        animations: "disabled",
      });
    }
    await a.click("摘下点灯人");
    await a.tab
      .locator(".account-entry .title-badge")
      .waitFor({ state: "hidden" });
    await a.click("佩戴点灯人");
    await a.tab.locator(".honor-grid .wearing").waitFor();
    await a.click("资料");
    await a.tab.locator(".account-card h2 .title-badge").waitFor();
    await a.tab.screenshot({ path: join(reportDir, "honor-profile.png") });
    checked("账号成就筛选、佩戴和摘下称号，个人资料同步展示");
    await a.tab.locator(".profile-tabs").getByText("好友").click();
    await a.click("分享好友链接");
    const link = await a.tab.locator(".my-uid input[readonly]").inputValue();
    assert.equal(link, origin + "/?friend=" + accounts.uids[0]);
    await b.tab.goto(link);
    const input = b.tab.locator(".friend-lookup input");
    assert.equal(await input.inputValue(), String(accounts.uids[0]));
    await b.tab.locator(".social-card").getByText(nickname).waitFor();
    assert(!b.tab.url().includes("friend="));
    // Return an error for the earlier search only after a newer search completed.
    let release!: () => void;
    const held = new Promise<void>((done) => {
      release = done;
    });
    await b.tab.route(
      "**/friends/lookup",
      async (route: any) => {
        await held;
        await route.fulfill({
          status: 404,
          json: { error: { code: "NOT_FOUND", message: "过期的查询结果" } },
        });
      },
      { times: 1 },
    );
    const sent = b.tab.waitForRequest(/\/friends\/lookup$/);
    await input.fill("999999999999999");
    await b.click("查找");
    await sent;
    await input.fill(link);
    await b.tab.locator(".social-card").getByText(nickname).waitFor();
    release();
    await delay(100);
    assert.equal(await b.tab.getByText("过期的查询结果").count(), 0);
    await b.click("加为好友");
    await a.pending();
    await a.click("同意");
    await b.tab.getByText("已经是好友", { exact: true }).waitFor();
    checked("手动分享与粘贴好友链接，旧查询晚到不覆盖新结果，好友关系双向更新");
    const filter = b.tab.getByLabel("筛选好友");
    await filter.fill("没有这个昵称");
    await b.tab.getByText("没有匹配的好友").waitFor();
    await filter.fill(String(accounts.uids[0]));
    await b.click("在线 1");
    const page = b.tab.locator("dialog.player-page[open]");
    await b.tab.locator(".social-card .profile-trigger").last().click();
    await page.getByText("还没有完赛记录").waitFor();
    assert.equal(await page.locator("h2").innerText(), nickname);
    await page.getByText("UID " + accounts.uids[0]).waitFor();
    await page.getByRole("button", { name: /成就与称号/ }).click();
    await page
      .locator(".player-trophies .equipped")
      .filter({ hasText: "点灯人" })
      .waitFor();
    assert.equal(await page.locator(".player-trophies button").count(), 0);
    await b.tab.screenshot({ path: join(reportDir, "player-page-390.png") });
    await b.tab.keyboard.press("Escape");
    await page.waitFor({ state: "hidden" });
    assert.equal(await filter.inputValue(), String(accounts.uids[0]));
    checked("好友头像打开主页，展示佩戴的称号，退出保留筛选");
    await b.tab.locator(".social-card .profile-trigger").last().click();
    await page.getByRole("button", { name: "私聊" }).click();
    await page.waitFor({ state: "hidden" });
    await b.tab
      .locator(".chat-head .title-badge")
      .filter({ hasText: "点灯人" })
      .waitFor();
    const inputA = a.tab.getByLabel("私聊消息");
    const inputB = b.tab.getByLabel("私聊消息");
    const hello = "晚上一起打个东风战吗？🀄";
    await b.click("一起打个东风战吗？");
    assert.equal(await inputB.inputValue(), "一起打个东风战吗？");
    assert.equal(await b.tab.locator(".chat-bubble").count(), 0);
    await inputB.fill(hello);
    await b.tab.locator(".chat-head .profile-trigger").click();
    await page.locator("h2").waitFor();
    await page.getByRole("button", { name: "私聊" }).click();
    await page.waitFor({ state: "hidden" });
    assert.equal(await inputB.inputValue(), hello);
    checked("好友主页直接打开指定私聊，在私聊中再次查看对方主页仍保留当前草稿");
    await b.click("发送");
    await a.tab
      .locator(".social-tabs button")
      .filter({ hasText: /消息.*1/ })
      .waitFor();
    assert.equal(
      await a.tab.locator(".inbox-link .social-badge").innerText(),
      "1",
    );
    await a.tab
      .locator(".social-tabs button")
      .filter({ hasText: /消息/ })
      .click();
    await a.tab.locator(".chat-contact").filter({ hasText: hello }).waitFor();
    await a.tab
      .locator(".chat-shell")
      .screenshot({ path: join(reportDir, "inbox-390.png") });
    await a.tab.locator(".chat-contact").click();
    await a.tab.locator(".chat-bubble").filter({ hasText: hello }).waitFor();
    await b.tab.locator(".chat-receipt").filter({ hasText: "已读" }).waitFor();
    await a.tab
      .locator(".inbox-link .social-badge")
      .waitFor({ state: "hidden" });
    checked("好友离开会话仍收到角标和摘要，选中后两端同步已读");
    const reply = "好呀，八点见！";
    await inputA.fill(reply);
    await a.tab
      .locator(".social-tabs")
      .getByText("好友", { exact: true })
      .click();
    await a.click("私聊");
    assert.equal(await inputA.inputValue(), reply);
    await a.click("发送");
    await b.tab.locator(".chat-bubble").filter({ hasText: reply }).waitFor();
    const follow = "我来开桌，等会儿邀请你。";
    await b.tab.route("**/chats/*/messages", async (route: any) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fetch();
      await route.abort("failed");
    });
    await inputB.fill(follow);
    await b.click("发送");
    await b.tab.getByText("发送结果未确认，重试不会重复发送").waitFor();
    await b.tab.unroute("**/chats/*/messages");
    await b.click("重试");
    await b.tab.waitForFunction(
      () =>
        document.querySelector<HTMLTextAreaElement>(".chat-compose textarea")
          ?.value === "",
    );
    await a.tab.locator(".chat-bubble").filter({ hasText: follow }).waitFor();
    await b.tab.locator(".chat-receipt").filter({ hasText: "已读" }).waitFor();
    assert.equal(
      await a.tab.locator(".chat-bubble").filter({ hasText: follow }).count(),
      1,
    );
    checked("双向私聊免刷新，切走保留草稿，丢失发送回执后重试未重复");
    await a.click("返回会话列表");
    await inputB.fill("表情发完再写的草稿");
    await b.click("小狐狸表情");
    const emotePicker = b.tab.locator(".chat-emote-picker");
    assert.equal(await emotePicker.locator(".table-emote").count(), 12);
    await b.tab.route("**/chats/*/messages", async (route: any) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fetch();
      await route.abort("failed");
    });
    await b.click("发送表情：比心");
    await b.tab.locator(".chat-emote-error").waitFor();
    await b.tab.unroute("**/chats/*/messages");
    await b.click("重试表情");
    await b.tab.locator(".chat-emote-error").waitFor({ state: "hidden" });
    assert.equal(await inputB.inputValue(), "表情发完再写的草稿");
    await a.tab
      .locator(".chat-preview")
      .filter({ hasText: "[比心]" })
      .waitFor();
    assert.equal(
      await a.tab.locator(".chat-contact .social-badge").innerText(),
      "1",
    );
    await a.tab.locator(".chat-contact").click();
    const heart = a.tab.locator('.chat-emote svg[aria-label="比心"]');
    await heart.waitFor();
    assert.equal(await heart.count(), 1);
    await b.tab.locator(".chat-receipt").filter({ hasText: "已读" }).waitFor();
    await a.click("小狐狸表情");
    await a.click("发送表情：加油");
    await b.tab.locator('.chat-emote svg[aria-label="加油"]').waitFor();
    await inputB.fill("");
    await b.click("小狐狸表情");
    for (const [width, height] of [
      [320, 640],
      [390, 844],
      [568, 320],
      [667, 375],
      [1280, 920],
    ]) {
      await b.tab.setViewportSize({ width, height });
      await delay(100);
      assert(
        await b.tab.locator(".chat-thread").evaluate((el: HTMLElement) => {
          const tray = el.querySelector(".chat-emote-picker")!;
          const log = el.querySelector(".chat-log")!;
          const composer = el
            .querySelector(".chat-compose")!
            .getBoundingClientRect();
          const latest = log
            .querySelector('.chat-emote svg[aria-label="加油"]')!
            .getBoundingClientRect();
          return (
            composer.top >= 0 &&
            composer.bottom <= window.innerHeight + 1 &&
            el.scrollWidth <= el.clientWidth &&
            tray.scrollWidth <= tray.clientWidth &&
            latest.top >= Math.max(0, log.getBoundingClientRect().top) &&
            latest.bottom <= composer.top &&
            log.scrollHeight - log.scrollTop - log.clientHeight < 3
          );
        }),
        "表情面板和最新一条消息应可见 " + width,
      );
      await b.tab.locator(".chat-shell").screenshot({
        path: join(reportDir, "friend-emotes-" + width + ".png"),
      });
    }
    await b.tab.keyboard.press("Escape");
    await emotePicker.waitFor({ state: "hidden" });
    checked(
      "好友私聊共用 12 枚小狐狸表情，草稿、重试、列表摘要、已读和横竖屏正常",
    );
    for (const width of [320, 390, 1280]) {
      await b.tab.setViewportSize({ width, height: 844 });
      assert(
        await b.tab
          .locator(".chat-thread")
          .evaluate((el: HTMLElement) => el.scrollWidth <= el.clientWidth),
      );
      await b.tab
        .locator(".chat-shell")
        .screenshot({ path: join(reportDir, "chat-" + width + ".png") });
      if (width === 1280)
        await b.tab.screenshot({
          path: join(reportDir, "chat-page.png"),
          fullPage: true,
        });
    }
    await b.tab.setViewportSize({ width: 390, height: 844 });
    await b.click("返回会话列表");
    await b.tab.locator(".chat-contact").click();
    await inputB.fill("   ");
    assert(
      await b.tab
        .getByRole("button", { name: "发送", exact: true })
        .isDisabled(),
    );
    await inputB.fill("🀄".repeat(501));
    assert(
      await b.tab
        .getByRole("button", { name: "发送", exact: true })
        .isDisabled(),
    );
    await inputB.fill("<em>普通文字</em>");
    await b.click("发送");
    await a.tab
      .locator(".chat-bubble")
      .filter({ hasText: "<em>普通文字</em>" })
      .waitFor();
    assert.equal(await a.tab.locator(".chat-bubble em").count(), 0);
    checked("手机与桌面会话无横溢，拒绝空白和超长消息，标签按纯文本渲染");
    await b.tab.locator(".chat-receipt").filter({ hasText: "已读" }).waitFor();
    await a.tab.goto("about:blank");
    const backlog = CHAT_PAGE_SIZE + 1;
    await b.tab.evaluate(async (count: number) => {
      const snapshot = await (await fetch("/api/v2/social/snapshot")).json();
      const id = snapshot.data.friends[0].chat.id;
      for (let i = 1; i <= count; i++) {
        const sent = await fetch("/api/v2/chats/" + id + "/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify(
            i === 2 ? { emote: "tea" } : { text: "离线留言 " + i },
          ),
        });
        if (!sent.ok) throw new Error("积压消息发送失败 " + sent.status);
      }
    }, backlog);
    await a.tab.goto(origin);
    await a.click("好友消息，" + backlog + " 条未读");
    await a.tab.locator(".chat-contact").click();
    const log = a.tab.locator(".chat-log");
    const count = a.tab.locator(".inbox-link .social-badge");
    await log.getByText("离线留言 1", { exact: true }).waitFor();
    await log.locator('.chat-emote svg[aria-label="喝茶"]').waitFor();
    assert.equal(await log.locator(".chat-line").count(), CHAT_PAGE_SIZE);
    assert.equal(await count.innerText(), String(backlog));
    await log.evaluate((el: HTMLElement) => {
      el.scrollTop = el.scrollHeight;
    });
    await a.tab.getByRole("button", { name: "好友消息，1 条未读" }).waitFor();
    await a.click("继续阅读");
    await log.getByText("离线留言 " + backlog, { exact: true }).waitFor();
    await log.evaluate((el: HTMLElement) => {
      el.scrollTop = el.scrollHeight;
    });
    await count.waitFor({ state: "hidden" });
    await a.click("返回会话列表");
    await a.tab.locator(".chat-contact").click();
    await a.click("加载更早消息");
    await log.getByText(hello, { exact: true }).waitFor();
    assert.equal(await log.locator(".chat-line").count(), backlog + 6);
    assert.equal(await heart.count(), 1);
    await log.evaluate((el: HTMLElement) => {
      el.scrollTop = 0;
    });
    await a.tab.locator(".chat-jump").waitFor();
    await inputB.fill("翻历史时收到的新消息");
    await b.click("发送");
    await log.getByText("翻历史时收到的新消息").waitFor();
    assert.equal(await log.evaluate((el: HTMLElement) => el.scrollTop), 0);
    assert.equal(await count.innerText(), "1");
    await a.tab.locator(".chat-jump").click();
    await count.waitFor({ state: "hidden" });
    checked("离线积压分批阅读，回看历史时新消息不抢滚动位置，回到底部才读完");
    await inputA.fill("重连后继续聊");
    const disconnected = a.tab.locator(".social-page .account-notice");
    await stop();
    await disconnected.waitFor();
    await start();
    await disconnected.waitFor({ state: "hidden" });
    assert.equal(await inputA.inputValue(), "重连后继续聊");
    if (await a.tab.evaluate(() => matchMedia("(pointer:fine)").matches))
      await inputA.press("Enter");
    else await a.click("发送");
    await b.tab
      .locator(".chat-bubble")
      .filter({ hasText: "重连后继续聊" })
      .waitFor();
    checked("服务重启后自动恢复会话和草稿，可继续收发");
    for (const user of [a, b]) {
      await user.click("首页");
      await user.click("点灯开桌");
      await user.tab.locator(".room-invite").waitFor();
    }
    const target = await a.code(),
      source = await b.code();
    assert.notEqual(source, target);
    await a.click("邀请好友");
    await a.click("私聊");
    await a.click("邀请入座");
    await b.click("邀请好友");
    await b.pending();
    await b.click("入座");
    await b.tab.locator(".leave-dialog").waitFor();
    await b.tab.keyboard.press("Escape");
    await b.click("返回");
    assert.equal(await b.code(), source);
    await b.click("邀请好友");
    await b.pending();
    await b.click("入座");
    await b.click("离开，去新的一桌");
    assert.equal(await b.code(), target);
    await a.click("返回");
    for (const user of [a, b]) {
      await user.tab.locator(".seat-card.occupied").nth(1).waitFor();
      assert.equal(await user.tab.locator(".seat-card.occupied").count(), 2);
      assert.equal(await user.tab.locator(".seat-card .tail-badge").count(), 2);
      await user.tab
        .locator(".seat-card .title-badge")
        .filter({ hasText: "点灯人" })
        .waitFor();
      assert(
        await user.tab.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      );
    }
    await b.tab.locator(".seat-card .profile-trigger").click();
    await page
      .locator(".player-banner .title-badge")
      .filter({ hasText: "点灯人" })
      .waitFor();
    assert.equal(await page.locator("h2").innerText(), nickname);
    assert.equal(await page.getByText(/UID/).count(), 0);
    await page.getByRole("button", { name: "私聊" }).click();
    const privateInput = page.getByLabel("私聊消息");
    await privateInput.fill("在牌桌上查看私聊，草稿留在原会话");
    await b.click("返回玩家主页");
    await page.getByRole("button", { name: "私聊" }).click();
    await privateInput.waitFor();
    assert.equal(
      await privateInput.inputValue(),
      "在牌桌上查看私聊，草稿留在原会话",
    );
    await privateInput.fill("");
    await b.click("关闭玩家主页");
    checked(
      "等待房仅对方真人头像可打开主页，牌桌入口隐藏 UID，桌上私聊可返回并保留草稿",
    );
    await b.tab.screenshot({
      path: join(reportDir, "friends-390.png"),
      fullPage: true,
    });
    checked("两位正式账号分桌就座，取消邀请保留原桌，确认后双方同步到同一张桌");
    await a.click("牌桌聊天");
    assert.equal(await a.tab.locator(".tc-palette button").count(), 10);
    await a.click("大家好，请多指教！");
    await b.tab
      .locator(".table-chat-pop")
      .filter({ hasText: "大家好，请多指教！" })
      .waitFor();
    await b.click("牌桌聊天");
    await b.tab.locator(".tc-row .profile-trigger").first().click();
    await page.locator("h2").waitFor();
    await b.click("关闭玩家主页");
    await b.click("表情");
    const stickers = b.tab.locator(".tc-palette .table-emote");
    assert.equal(await stickers.count(), 12);
    await b.click("发送表情：招手");
    await a.tab.locator(".tc-log svg[aria-label=招手]").waitFor();
    await a.tab.locator(".table-chat-panel").screenshot({
      path: join(reportDir, "table-chat-quick.png"),
    });
    await a.click("关闭牌桌聊天");
    const tableInput = b.tab.getByLabel("牌桌消息", { exact: true });
    await tableInput.fill("🀄".repeat(81));
    await b.tab
      .locator(".tc-form [role=alert]")
      .filter({ hasText: "每条消息最多 80 字" })
      .waitFor();
    await tableInput.fill("先来一局东风战吧。");
    await b.click("发送牌桌消息");
    await a.tab
      .locator(".table-chat-pop")
      .filter({ hasText: "先来一局东风战吧。" })
      .waitFor();
    await a.click("牌桌聊天");
    await a.click("表情");
    await a.click("发送表情：好运");
    await b.tab.locator(".tc-log svg[aria-label=好运]").waitFor();
    await b.tab.locator(".tc-log .title-badge").first().waitFor();
    checked("好友私聊、同桌座位及牌桌消息都能看到对方佩戴的称号");
    for (const [width, height] of [
      [320, 640],
      [390, 844],
      [667, 375],
      [1366, 840],
    ]) {
      await b.tab.setViewportSize({ width, height });
      const panel = b.tab.locator(".table-chat-panel");
      const bounds = await panel.boundingBox();
      assert(
        bounds &&
          bounds.x >= 0 &&
          bounds.y >= 0 &&
          bounds.x + bounds.width <= width + 1,
      );
      assert(
        await panel.evaluate(
          (el: HTMLElement) => el.scrollWidth <= el.clientWidth,
        ),
      );
      await b.tab.evaluate(() => window.scrollTo(0, 0));
      await delay(120);
      await b.tab.screenshot({
        path: join(reportDir, "table-chat-" + width + ".png"),
      });
      if (width === 390)
        await panel.screenshot({
          path: join(reportDir, "table-chat-panel.png"),
        });
    }
    await b.tab.setViewportSize({ width: 390, height: 844 });
    await b.click("气泡已开");
    await b.click("关闭牌桌聊天");
    const senderInput = a.tab.getByLabel("牌桌消息", { exact: true });
    await senderInput.fill("<b>只当文字</b>");
    await a.tab.locator(".tc-form .primary:enabled").waitFor();
    await senderInput.press("Enter");
    await b.tab.locator(".table-chat-toggle b").waitFor();
    assert.equal(await b.tab.locator(".table-chat-pop").count(), 0);
    await b.click("牌桌聊天");
    await b.tab.locator(".tc-log").getByText("<b>只当文字</b>").waitFor();
    assert.equal(await b.tab.locator(".tc-log b").count(), 0);
    await b.click("气泡已关");
    await b.tab.keyboard.press("Escape");
    await b.tab.locator(".table-chat-panel").waitFor({ state: "hidden" });
    await a.click("关闭牌桌聊天");
    checked(
      "同桌双向收发文字、快捷语和手绘表情，关闭气泡仍可阅读，横竖屏面板不溢出",
    );
    await b.tab.locator(".inbox-link").click();
    await b.tab.locator(".chat-contact").click();
    await inputB.fill("会话关闭后的草稿");
    await a.click("邀请好友");
    await a.click("解除好友");
    await a.tab
      .locator(".social-confirm")
      .getByText(/双方的聊天记录都会清除/)
      .waitFor();
    await a.click("确定");
    await b.tab.getByText("还没有可以私聊的好友").waitFor();
    assert.equal(await inputB.count(), 0);
    assert.equal(await b.tab.locator(".chat-bubble").count(), 0);
    checked(
      "按在线状态和 UID 找好友，确认解除关系后对方正在打开的会话同步关闭",
    );
  } catch (error) {
    for (const [name, user] of [
      ["sender", a],
      ["recipient", b],
    ] as const) {
      await user.tab.screenshot({
        path: join(reportDir, name + "-failure.png"),
        fullPage: true,
      });
    }
    throw error;
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
}
try {
  await start();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  const documentResponse = await page.goto(origin);
  assert.equal(documentResponse.headers()["cache-control"], "no-cache");
  const script = await page
    .locator("script[type=module][src]")
    .getAttribute("src");
  const asset = await fetch(new URL(script, origin), { method: "HEAD" });
  assert.match(asset.headers.get("cache-control") ?? "", /immutable/);
  const missing = await fetch(origin + "/assets/stale-chunk.js");
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  const unknown = await fetch(origin + "/api/v2/unknown");
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, "NOT_FOUND");
  checked(
    "入口可重新校验，带版本的资源可长期缓存，缺失资源和未知接口正确返回 404",
  );
  await wait("#nickname");
  await snapshot("welcome", 1440, 920);
  await snapshot("welcome", 390, 844);
  await page.locator("#nickname").fill("🀄".repeat(16));
  assert(await button("入座").isEnabled());
  assert.equal(await page.locator("#nickname").inputValue(), "🀄".repeat(16));
  await page.locator("#nickname").fill("🀄".repeat(17));
  assert(await button("入座").isDisabled());
  assert.match(await page.locator("#nickname-hint").innerText(), /16/);
  checked("表情昵称按字符计数，16 字可入座，超长有提示");
  await page.locator("#nickname").fill("冬夜里的松树与白雪");
  await click("入座");
  await wait(".public-empty");
  await snapshot("home", 390, 844);
  await click("排行榜");
  await wait(".board-table");
  await snapshot("leaderboard", 320, 640);
  await snapshot("leaderboard", 1366, 840);
  assert.equal(await page.locator(".board-me").count(), 0);
  await click("查看竹间听雨的主页");
  await wait(".player-banner");
  assert.equal(await page.locator(".player-contact").count(), 0);
  await click("关闭玩家主页");
  await click("好友榜");
  await button("登录账号").waitFor();
  await click("首页");
  await page.setViewportSize({ width: 390, height: 844 });
  await wait(".public-empty");
  checked("游客可以浏览全服榜，好友榜提示登录");
  let committedCode = "";
  await page.route(
    "**/api/v2/rooms",
    async (route: any) => {
      const response = await route.fetch();
      assert(response.ok());
      committedCode = (await response.json()).data.inviteCode;
      await route.abort("failed");
    },
    { times: 1 },
  );
  await click("点灯开桌");
  await wait(".toast");
  await page.locator(".toast button").click();
  await click("点灯开桌");
  await wait(".room-page");
  const original = await roomCode();
  assert.equal(original, committedCode);
  checked("已落库的开桌响应丢失，手动重试恢复同一房间");
  await click("复制邀请链接");
  assert.equal(
    await page.locator(".room-page input[readonly]").inputValue(),
    origin + "/?invite=" + original,
  );
  await click("首页");
  await click("点灯开桌");
  await wait(".leave-dialog");
  await page.keyboard.press("Escape");
  await click("回到牌桌");
  assert.equal(await roomCode(), original);
  await click("首页");
  await page
    .getByLabel("房间邀请码")
    .fill(original === "000000" ? "111111" : "000000");
  await click("入座");
  await click("离开，去新的一桌");
  await wait(".toast");
  await page.locator(".toast button").click();
  await click("回到牌桌");
  assert.equal(await roomCode(), original);
  checked("复制受限时手动分享，取消和无效邀请码均保留原座");
  await click("规则");
  await wait(".rules-page");
  await restartAt(".rules-page");
  await click("返回");
  assert.equal(await roomCode(), original);
  await click("首页");
  await click("点灯开桌");
  await wait(".leave-dialog");
  const second = await context.newPage();
  await second.goto(origin);
  await second.getByRole("button", { name: "在这里继续" }).click();
  await second.locator(".room-page").waitFor();
  await page.locator(".leave-dialog").waitFor({ state: "hidden" });
  await click("在这里继续");
  await second.locator(".takeover").waitFor();
  await second.close();
  await click("回到牌桌");
  assert.equal(await roomCode(), original);
  checked("重启后保留规则页，换页接管会取消换桌确认，收回控制后原座仍在");
  await click("首页");
  // Changing the OS clock during a session must not change matchmaking time.
  await page.clock.setFixedTime(new Date(Date.now() + 6 * 3600_000));
  await click("随机匹配");
  assert.match(await page.locator(".leave-dialog").innerText(), /取消匹配/);
  await click("离开并开始匹配");
  await wait(".match-clock");
  await delay(1150);
  assert.match(await page.locator(".match-clock").innerText(), /^0:0[0-4]$/);
  await click("不等了");
  await page.clock.setFixedTime(new Date());
  await button("随机匹配").waitFor();
  assert.equal(await button("回到牌桌").count(), 0);
  await click("点灯开桌");
  await wait(".room-page");
  assert.notEqual(await roomCode(), original);
  checked(
    "系统时间快 6 小时仍按服务器时间匹配，入队释放原座，取消后可重新开桌",
  );
  await snapshot("empty", 667, 375);
  await snapshot("empty", 844, 390);
  await page.getByLabel("2 号位假想妖档位").selectOption("BASIC");
  await page.getByLabel("3 号位假想妖档位").selectOption("ADVANCED");
  await click("补齐空位");
  await page.locator(".seat-card.occupied").nth(3).waitFor();
  for (const [i, value] of ["BASIC", "ADVANCED", "STANDARD"].entries()) {
    assert.equal(
      await page.getByLabel(i + 2 + " 号位假想妖档位").inputValue(),
      value,
    );
  }
  const portrait = async (tail: string) => {
    const image = page.locator(`.seat-avatar img[alt="${tail}尾假想妖"]`);
    return image.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      return img.currentSrc;
    });
  };
  const portraits = await Promise.all(["一", "六", "三"].map(portrait));
  await page.getByLabel("4 号位假想妖档位").selectOption("MASTER");
  portraits.push(await portrait("九"));
  for (const src of portraits) assert.match(src, /\.svg$/);
  assert.equal(new Set(portraits).size, 4);
  checked("四档假想妖的矢量头像各不相同，换档后立即更新");
  await click("准备");
  await button("取消准备").waitFor();
  await snapshot("room", 320, 640);
  await snapshot("room", 390, 844);
  await snapshot("room", 667, 375);
  await snapshot("room", 844, 390);
  await snapshot("room", 1366, 840);
  checked("一键补齐保留各席档位，四家准备");
  await page.setViewportSize({ width: 390, height: 844 });
  await click("开局");
  await wait(".hand-panel");
  await wait(".table-layout");
  assert.equal(threeAssets.size, 0);
  await snapshot("game", 320, 640);
  await snapshot("game", 390, 844);
  await click("牌桌聊天");
  await click("表情");
  await click("发送表情：加油");
  await page.locator(".tc-log svg[aria-label=加油]").waitFor();
  async function chatFits(width: number, height: number) {
    await page.setViewportSize({ width, height });
    await delay(240);
    const panel = await page.locator(".table-chat-panel").boundingBox();
    const actions = await page.locator(".action-row").boundingBox();
    assert(
      panel &&
        actions &&
        panel.height > 110 &&
        panel.y + panel.height <= actions.y,
      JSON.stringify({ width, panel, actions }),
    );
    await page.screenshot({
      path: join(reportDir, "table-chat-game-" + width + ".png"),
    });
  }
  await chatFits(320, 640);
  await chatFits(390, 844);
  await click("关闭牌桌聊天");
  await page.setViewportSize({ width: 1366, height: 840 });
  await delay(350);
  if (await page.locator(".game-topline").getByText("换成平面牌桌").count()) {
    await wait(".table-3d canvas");
    await delay(750);
    assert.deepEqual([...threeAssets].sort(), [
      "Table3D",
      "three-core",
      "three-webgl",
    ]);
    checked("首页与竖屏牌桌未下载 3D 脚本，横屏才加载并显示 3D 牌桌");
  } else {
    assert.equal(threeAssets.size, 0);
    await wait(".table-layout");
    checked("首页、竖屏与无 WebGL 2 的横屏均未下载 3D 脚本");
  }
  await snapshot("game", 1366, 840);
  await click("牌桌聊天");
  await page.locator(".tc-log svg[aria-label=加油]").waitFor();
  await chatFits(1366, 840);
  await click("表情");
  await chatFits(667, 375);
  await chatFits(844, 390);
  await click("关闭牌桌聊天");
  checked("牌桌聊天避开出牌和计时区，切换视图保留本桌消息");
  await page.setViewportSize({ width: 390, height: 844 });
  await wait(".table-layout");
  await restartAt(".hand-panel");
  checked("牌局中重启服务，恢复原座与牌桌操作");
  await click("交给假想妖托管");
  await page.locator(".rankings").waitFor({ timeout: 90000 });
  await page.locator(".match-awards").filter({ hasText: "东风客" }).waitFor();
  await snapshot("final", 320, 640);
  await snapshot("final", 390, 844);
  await snapshot("final", 1366, 840);
  checked("真实牌局托管至终局，长昵称结算与窄屏布局");
  await page.locator(".match-awards").click();
  await page
    .locator('.honor-filter [aria-pressed="true"]')
    .filter({ hasText: "本场新获" })
    .waitFor();
  assert.equal(await page.locator(".honor-grid .locked").count(), 0);
  await click("佩戴东风客");
  await wait(".honor-grid .wearing");
  await click("返回");
  await wait(".rankings");
  checked("游客首场自动获得东风客，从终局佩戴再返回结算");
  await page.route(
    "**/rematch",
    (route: any) =>
      route.fulfill({
        status: 409,
        json: {
          error: { code: "ALREADY_IN_ROOM", message: "同桌成员已有其他房间" },
        },
      }),
    { times: 1 },
  );
  await click("再来一场");
  await wait('.final-modal [role="alert"]');
  assert.match(
    await page.locator('.final-modal [role="alert"]').innerText(),
    /其他房间/,
  );
  checked("续桌失败时在结算对话框内说明原因");

  const received = page.waitForResponse(/\/replay$/);
  await click("看牌谱");
  await wait(".replay-board");
  const replay = (await (await received).json()).data;
  const seat = page.getByLabel("视角");
  const range = page.getByLabel("回放进度");
  const reveal = page.getByLabel("亮出四家手牌");
  assert.equal(await seat.inputValue(), String(replay.viewerSeat));
  assert.equal(await page.locator(".replay-hand .tile.back").count(), 39);
  assert.equal(await range.inputValue(), "0");
  await page.locator(".replay-heading h1").click();
  await page.keyboard.press("ArrowRight");
  assert.equal(await range.inputValue(), "1");
  await page.keyboard.press("Home");
  assert.equal(await range.inputValue(), "0");
  const saves: string[] = [];
  page.on("request", (req: { method(): string; url(): string }) => {
    if (req.method() === "PUT" && req.url().endsWith("/replay-position"))
      saves.push(req.url());
  });
  await page.getByLabel("播放速度").selectOption("4");
  await click("播放");
  await delay(2300);
  // A short abortive draw may have finished before the pause at 4x.
  if (await button("重播").isVisible())
    assert.equal(await range.inputValue(), await range.getAttribute("max"));
  else await click("暂停");
  await delay(600);
  const step = Number(await range.inputValue());
  assert(step > 4);
  assert(saves.length >= 1 && saves.length <= 2);
  checked(
    "牌谱默认本人视角，键盘逐步与 4 倍播放 " +
      step +
      " 步，写入进度 " +
      saves.length +
      " 次",
  );
  await snapshot("replay", 1366, 840);
  await snapshot("replay", 390, 844);
  await reveal.check();
  assert.equal(await page.locator(".replay-hand .tile.back").count(), 0);
  await page.locator(".replay-wall summary").click();
  assert.equal(await page.locator(".replay-wall .tile").count(), 136);
  await page.locator(".replay-wall summary").click();
  await click("局末");
  await wait(".replay-settlement");
  const other = String((replay.viewerSeat + 2) % 4);
  await page.route("**/replay-position", async (route: any) => {
    if (route.request().method() === "PUT") await delay(600);
    await route.continue();
  });
  const saved = page.waitForResponse(
    (response: any) =>
      response.url().endsWith("/replay-position") &&
      response.request().method() === "PUT",
  );
  await seat.selectOption(other);
  await click("返回结算");
  await click("看牌谱");
  await wait(".replay-board");
  assert((await saved).ok());
  assert.equal(await seat.inputValue(), other);
  assert.equal(await reveal.isChecked(), false);
  assert.equal(await range.inputValue(), await range.getAttribute("max"));
  await restartAt(".replay-board");
  assert.equal(await seat.inputValue(), other);
  checked(
    "牌山 136 张，慢保存时立即重看仍保留局末和视角，亮牌默认关闭，断线恢复不跳页",
  );
  await click("返回结算");
  await click("返回首页");
  await page
    .locator(".account-entry .title-badge")
    .filter({ hasText: "东风客" })
    .waitFor();
  await click("个人信息");
  await click("战绩");
  await page
    .locator(".history-filters")
    .getByLabel("赛制")
    .selectOption("EAST_ONLY");
  await page.locator(".history-card").first().click();
  await wait(".history-list .hand-heading");
  const hands = await page.locator(".history-list .hand-heading").count();
  assert.equal(
    hands,
    replay.events.filter((e: { type: string }) => e.type === "DEAL").length,
  );
  await snapshot("history", 390, 844);
  await button("看这一局").last().scrollIntoViewIfNeeded();
  const position = await page.evaluate(() => window.scrollY);
  await button("看这一局").last().click();
  await wait(".replay-board");
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.equal(await page.getByLabel("局次").inputValue(), String(hands - 1));
  assert.equal(await range.inputValue(), "0");
  assert.equal(await seat.inputValue(), String(replay.viewerSeat));
  await click("返回战绩");
  await wait(".history-detail-title");
  assert(Math.abs((await page.evaluate(() => window.scrollY)) - position) <= 2);
  assert(
    await button("看这一局")
      .last()
      .evaluate((el: Element) => document.activeElement === el),
  );
  await click("返回战绩");
  assert.equal(
    await page.locator(".history-filters").getByLabel("赛制").inputValue(),
    "EAST_ONLY",
  );
  assert(
    await page
      .locator(".history-card")
      .first()
      .evaluate((el: Element) => document.activeElement === el),
  );
  checked(
    "战绩和牌谱逐局一致，指定局从本人视角开局，返回保留筛选、滚动与键盘焦点",
  );
  await checkFriends();
  assert.deepEqual(failures, []);
  writeFileSync(
    join(reportDir, "journey.json"),
    JSON.stringify(
      {
        browser: browserName + " " + browser.version(),
        touch,
        scope: "local SQLite, FAST_TEST, emulated viewports",
        hands,
        steps,
        snapshots,
      },
      null,
      2,
    ),
  );
  console.log(reportDir);
} catch (e) {
  console.error(
    failures,
    (await page.locator("body").innerText()).slice(0, 750),
  );
  await page.screenshot({
    path: join(reportDir, "failure.png"),
    fullPage: true,
  });
  throw e;
} finally {
  await browser.close();
  await stop();
  await accounts.close();
}
