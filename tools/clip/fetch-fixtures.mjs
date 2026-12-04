#!/usr/bin/env node
// Download public-domain / CC0 test photos into PXD_CLIP_FIXTURES (default ~/wo/pxd-images/fixtures).
// Not part of the extension bundle; photos are never committed to git.

import { mkdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const thisFile = fileURLToPath(import.meta.url);
const UA = "plexus-diagram-clip-fixtures/1.0 (https://github.com/Svyk/plexus-diagram)";

export const FIXTURE_IMAGES = [
  {
    id: "cat",
    file: "cat.jpg",
    caption: "a photo of a cat",
    license: "Public domain",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5c/Domestic_cat_2011_G02.jpg/960px-Domestic_cat_2011_G02.jpg",
  },
  {
    id: "dog",
    file: "dog.jpg",
    caption: "a portrait of a dog",
    license: "CC0",
    url: "https://upload.wikimedia.org/wikipedia/commons/5/5a/Dog-portrait-1367008135LpJ.jpg",
  },
  {
    id: "bicycle",
    file: "bicycle.jpg",
    caption: "a bicycle parked outdoors",
    license: "CC0",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/3/31/Fixed_bollard_bicycle_stand.jpg/960px-Fixed_bollard_bicycle_stand.jpg",
  },
  {
    id: "lighthouse",
    file: "lighthouse.jpg",
    caption: "a lighthouse on the coast",
    license: "CC0",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/4/4e/Cape_Reinga_Lighthouse._NZ_%2820193721576%29.jpg/960px-Cape_Reinga_Lighthouse._NZ_%2820193721576%29.jpg",
  },
  {
    id: "airplane",
    file: "airplane.jpg",
    caption: "a jet airplane",
    license: "CC0",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/f/f9/Airplane-jet-aviation-aircraft-1_%2823698183143%29.jpg/960px-Airplane-jet-aviation-aircraft-1_%2823698183143%29.jpg",
  },
  {
    id: "pizza",
    file: "pizza.jpg",
    caption: "a cheese and pepperoni pizza",
    license: "CC0",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c2/Pizza_with_pepperoni%2C_sausage%2C_cheese%2C_and_tomato_paste_-_Massachusetts.jpg/960px-Pizza_with_pepperoni%2C_sausage%2C_cheese%2C_and_tomato_paste_-_Massachusetts.jpg",
  },
  {
    id: "sailboat",
    file: "sailboat.jpg",
    caption: "sailboats on the ocean",
    license: "Public domain",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/2/23/Ocean_sailboats.jpg/960px-Ocean_sailboats.jpg",
  },
  {
    id: "sunflower",
    file: "sunflower.jpg",
    caption: "yellow sunflowers in a garden",
    license: "Public domain",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/e/eb/Sunflowers_helianthus_annuus.jpg/960px-Sunflowers_helianthus_annuus.jpg",
  },
  {
    id: "violin",
    file: "violin.jpg",
    caption: "a wooden violin",
    license: "CC0",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/8/8f/Ginger_Smock%27s_violin%2C_at_the_Smithsonian.jpg/960px-Ginger_Smock%27s_violin%2C_at_the_Smithsonian.jpg",
  },
  {
    id: "coffee",
    file: "coffee.jpg",
    caption: "a cup of espresso coffee",
    license: "Public domain",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/4/41/Espresso_BW_1.jpg/960px-Espresso_BW_1.jpg",
  },
  {
    id: "mountain",
    file: "mountain.jpg",
    caption: "a snowy mountain peak",
    license: "CC0",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/0/0c/Snowy_mountain_peak_as_seen_from_the_route_of_Everest_Base_camp_trek_in_Nepal%2C_photographed_on_November_26%2C_2023.jpg/960px-Snowy_mountain_peak_as_seen_from_the_route_of_Everest_Base_camp_trek_in_Nepal%2C_photographed_on_November_26%2C_2023.jpg",
  },
  {
    id: "train",
    file: "train.jpg",
    caption: "a steam locomotive train",
    license: "CC0",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/e/ea/Steam_Locomotive_RSTM_2.JPG/960px-Steam_Locomotive_RSTM_2.JPG",
  },
  {
    id: "butterfly",
    file: "butterfly.jpg",
    caption: "an orange monarch butterfly",
    license: "CC0",
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/7/7e/Monarch_butterfly_%2820569388074%29.jpg/960px-Monarch_butterfly_%2820569388074%29.jpg",
  },
];

export function defaultFixturesDir() {
  return resolve(process.env.PXD_CLIP_FIXTURES || resolve(homedir(), "wo/pxd-images/fixtures"));
}

export async function fetchClipFixtures({ dir = defaultFixturesDir(), log = (s) => process.stdout.write(`${s}\n`) } = {}) {
  await mkdir(dir, { recursive: true });
  for (const item of FIXTURE_IMAGES) {
    const outPath = resolve(dir, item.file);
    try {
      const info = await stat(outPath);
      if (info.isFile() && info.size > 1000) {
        log(`[cached] ${item.file} (${info.size} bytes)`);
        continue;
      }
    } catch { /* download */ }
    let res = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1500 * attempt));
      res = await fetch(item.url, { headers: { "User-Agent": UA }, redirect: "follow" });
      if (res.status !== 429) break;
    }
    if (!res.ok) throw new Error(`Failed to fetch ${item.url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    await writeFile(outPath, buf);
    log(`[saved]  ${item.file} (${buf.length} bytes, ${item.license})`);
    await new Promise((r) => setTimeout(r, 350));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === thisFile) {
  await fetchClipFixtures();
}
