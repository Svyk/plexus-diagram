// I1-4: the unrecorded warm-up after a build swap. The first scenario after the served build changes carries the extension
// load and the other extensions' reaction to it; this run absorbs that before the first measured scenario. It writes no row.
// ctx: { ensure(needs), findBtns(re), input: { move, down, up }, cam: { save, restore }, quiet(opts), sleep, now, log }.
const HOLD = 120;

export async function warmUp(ctx) {
  const now = ctx.now || (() => Date.now());
  const sleep = ctx.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const t0 = now();
  const press = async (b) => { await ctx.input.move(b.x, b.y); await ctx.input.down(b.x, b.y); await sleep(HOLD); await ctx.input.up(b.x, b.y); };
  let zoomed = false;
  try {
    await ctx.ensure("board");
    await ctx.quiet({ gap: 1000, max: 15000 }); // settle
    await ctx.cam.save();
    const zin = (await ctx.findBtns(/zoom in/i))[0];
    if (zin) {
      await press(zin);
      await sleep(400);
      const zout = (await ctx.findBtns(/zoom out/i))[0];
      if (zout) { await press(zout); zoomed = true; }
      await sleep(400);
    }
    await ctx.cam.restore();
    await ctx.quiet({ gap: 1000, max: 15000 }); // idle
  } catch (e) {
    ctx.log?.(`warm-up stopped: ${String((e && e.message) || e).slice(0, 160)}`);
  }
  const ms = Math.round(now() - t0);
  ctx.log?.(`warm-up done in ${ms} ms${zoomed ? "" : " (no zoom step)"}`);
  return ms;
}
