import fs from "node:fs";
import path from "node:path";

// Adjust if your books/ folder is at a different path
const BOOKS_DIR = process.env.BOOKS_DIR || "graycopies/books";
const INDEX_PATH = path.join(BOOKS_DIR, "index.json");
const BOTS_PATH = path.join(BOOKS_DIR, "bots.json");

const WRITER_BOTS = [
  { name: "Solis", role: "Science Specialist", category: "Science" },
  { name: "Meridian", role: "Philosophy Specialist", category: "Philosophy" },
  { name: "Vesper", role: "History Specialist", category: "History" },
  { name: "Quill", role: "Art & Culture Specialist", category: "Art & Culture" },
  { name: "Atlas", role: "Society Specialist", category: "Society" }
];

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function normalizeKey(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function slugify(str) {
  return String(str || "book")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "book";
}

function guessCategory(text) {
  const s = String(text || "").toLowerCase();
  if (/science|physics|biology|space|planet|climate|energy|quantum|nasa|isro/.test(s)) return "Science";
  if (/philosoph|ethics|logic|exist|consciousness|stoic|moral/.test(s)) return "Philosophy";
  if (/history|war|empire|century|ancient|dynasty|revolution|battle/.test(s)) return "History";
  if (/film|music|art|literature|novel|cinema|poetry|painting|theatre|culture/.test(s)) return "Art & Culture";
  if (/technology|software|internet|ai|computer|chip|robot|digital|app/.test(s)) return "Technology";
  return "Society";
}

async function fetchTrendingCandidates() {
  const feeds = [
    "https://trends.google.com/trending/rss?geo=IN",
    "https://trends.google.com/trending/rss?geo=US"
  ];
  const out = [];
  for (const url of feeds) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const xml = await res.text();
      const matches = [...xml.matchAll(/<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/gi)];
      for (const m of matches.slice(1, 15)) {
        const clean = m[1].trim();
        if (clean && !clean.toLowerCase().includes("daily search trends")) {
          out.push(clean);
        }
      }
    } catch {
      // Ignore temporary RSS errors
    }
  }
  return [...new Set(out)];
}

async function fetchWikipediaTopic(query) {
  // Search Wikipedia for best match
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json`;
  const sRes = await fetch(searchUrl, { headers: { "User-Agent": "graycopies-bot/1.0 (https://games.peepalped.in/graycopies/)" } });
  if (!sRes.ok) return null;
  const sData = await sRes.json();
  const title = sData?.query?.search?.[0]?.title;
  if (!title) return null;

  // Fetch plain-text extract of the article
  const exUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts|pageimages&explaintext=1&piprop=original|thumbnail&pithumbsize=800&titles=${encodeURIComponent(title)}&format=json`;
  const exRes = await fetch(exUrl, { headers: { "User-Agent": "graycopies-bot/1.0 (https://games.peepalped.in/graycopies/)" } });
  if (!exRes.ok) return null;
  const exData = await exRes.json();
  const pages = exData?.query?.pages || {};
  const page = Object.values(pages)[0];
  if (!page || !page.extract) return null;

  return {
    title: page.title,
    extract: page.extract,
    image: page.thumbnail?.source || page.original?.source || "",
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/\s+/g, "_"))}`
  };
}

async function fetchRandomWikipediaTopic() {
  const url = "https://en.wikipedia.org/api/rest_v1/page/random/summary";
  const res = await fetch(url, { headers: { "User-Agent": "graycopies-bot/1.0 (https://games.peepalped.in/graycopies/)" } });
  if (!res.ok) return null;
  const data = await res.json();
  if (!data?.title) return null;
  return fetchWikipediaTopic(data.title);
}

function buildChaptersFromExtract(topicTitle, extract, image) {
  // Split Wikipedia plain text into sections using == Heading ==
  const rawSections = extract.split(/\n==+\s*([^=]+?)\s*==+\n/g);
  const chapters = [];

  const skipHeadings = /^(see also|references|external links|further reading|notes|bibliography|sources|gallery)$/i;

  // Intro section
  const intro = (rawSections[0] || "").trim();
  if (intro.length > 120) {
    chapters.push({
      heading: `Chapter 1: Understanding ${topicTitle}`,
      text: intro.slice(0, 2600).trim(),
      ...(image ? { image } : {})
    });
  }

  // Subsequent sections
  for (let i = 1; i < rawSections.length - 1; i += 2) {
    const heading = (rawSections[i] || "").trim();
    const body = (rawSections[i + 1] || "").trim();
    if (!heading || skipHeadings.test(heading)) continue;
    if (body.length < 180) continue;

    chapters.push({
      heading: `Chapter ${chapters.length + 1}: ${heading}`,
      text: body.slice(0, 2600).trim()
    });
    if (chapters.length >= 6) break;
  }

  return chapters;
}

async function run() {
  ensureDir(BOOKS_DIR);
  const index = readJson(INDEX_PATH, []);
  const existingKeys = new Set(index.map(b => normalizeKey(b.title)));
  const bots = readJson(BOTS_PATH, []);

  // Try trending candidates first, skipping topics already in index.json
  const candidates = await fetchTrendingCandidates();
  let wiki = null;

  for (const cand of candidates.slice(0, 10)) {
    const found = await fetchWikipediaTopic(cand);
    if (found && !existingKeys.has(normalizeKey(found.title))) {
      const testChapters = buildChaptersFromExtract(found.title, found.extract, found.image);
      if (testChapters.length >= 2) {
        wiki = found;
        break;
      }
    }
  }

  // Fallback to a random Wikipedia article if all trending topics were already covered
  if (!wiki) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const found = await fetchRandomWikipediaTopic();
      if (found && !existingKeys.has(normalizeKey(found.title))) {
        const testChapters = buildChaptersFromExtract(found.title, found.extract, found.image);
        if (testChapters.length >= 2) {
          wiki = found;
          break;
        }
      }
    }
  }

  if (!wiki) {
    console.log("No suitable new Wikipedia topic found this run.");
    return;
  }

  const chapters = buildChaptersFromExtract(wiki.title, wiki.extract, wiki.image);
  const category = guessCategory(`${wiki.title} ${wiki.extract.slice(0, 400)}`);
  const matchedBot =
    bots.find(b => (b.role || "").toLowerCase().includes(category.toLowerCase())) ||
    WRITER_BOTS.find(b => b.category === category) ||
    WRITER_BOTS[4];

  const subtitle = (wiki.extract.split(/\n/)[0] || `An evolving archive volume on ${wiki.title}.`)
    .slice(0, 180)
    .trim();

  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `${dateTag}-free-${slugify(wiki.title)}.json`;
  const bookId = `free_${Date.now()}`;

  const bookData = {
    id: bookId,
    title: wiki.title,
    subtitle,
    category,
    author: matchedBot.name,
    sourceType: "free-bot",
    createdAt: Date.now(),
    coverImage: wiki.image || "",
    council: [
      {
        bot: matchedBot.name,
        note: `Compiled this volume from Wikipedia public knowledge under ${category}.`
      },
      {
        bot: "Pulse",
        note: `Selected "${wiki.title}" to expand live coverage across trending and encyclopedic topics.`
      }
    ],
    contributors: [matchedBot.name, "Pulse"],
    parts: [{ number: 1, chapters }],
    chapters, // mirror for backward compatibility
    references: [{ title: `Wikipedia: ${wiki.title}`, url: wiki.url }]
  };

  writeJson(path.join(BOOKS_DIR, fileName), bookData);

  const newEntry = {
    id: bookId,
    title: bookData.title,
    subtitle: bookData.subtitle,
    category: bookData.category,
    file: fileName,
    coverImage: wiki.image || "",
    partsCount: 1,
    chaptersCount: chapters.length,
    createdAt: bookData.createdAt
  };

  writeJson(INDEX_PATH, [newEntry, ...index]);
  console.log(`Free bot published "${bookData.title}" (${chapters.length} chapters) -> ${fileName}`);
}

run().catch((err) => {
  console.error("Free bot run failed:", err);
  process.exit(1);
});
