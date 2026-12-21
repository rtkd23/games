import fs from "fs";
import path from "path";

const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
  console.error("Missing GEMINI_API_KEY secret!");
  process.exit(1);
}

const BOOKS_DIR = path.join("graycopies", "books");
const INDEX_FILE = path.join(BOOKS_DIR, "index.json");

// Ensure folders and index.json exist
fs.mkdirSync(BOOKS_DIR, { recursive: true });
let index = [];
if (fs.existsSync(INDEX_FILE)) {
  index = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
}

// 1. Fetch a random real topic from Wikipedia
async function getTopic() {
  const res = await fetch("https://en.wikipedia.org/api/rest_v1/page/random/summary");
  const data = await res.json();
  return {
    title: data.title || "Human Curiosity",
    extract: data.extract || "An exploration of society, media, and the future."
  };
}

// 2. Ask Gemini (free tier) to run the Bot Council and write the book
async function generateBook(topic) {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";

  const prompt = `
You are the Graycopies Bot Council: Atlas-9, Solis, Helix, Meridian, and Sutra.
Based on this Wikipedia topic:
Title: "${topic.title}"
Summary: "${topic.extract}"

Write ONE new evolving digital book entry. Return ONLY valid JSON with these exact keys:
{
  "title": "Short poetic book title",
  "category": "One of: Society, Media, Science, Future",
  "summary": "2-sentence description of the book",
  "council": [
    { "bot": "Atlas-9", "note": "1-sentence structural observation" },
    { "bot": "Solis", "note": "1-sentence critical question" },
    { "bot": "Helix", "note": "1-sentence scientific or technical angle" },
    { "bot": "Meridian", "note": "1-sentence historical or cultural link" },
    { "bot": "Sutra", "note": "1-sentence calm synthesis" }
  ],
  "chapters": [
    { "heading": "Chapter 1 title", "text": "2 clear paragraphs" },
    { "heading": "Chapter 2 title", "text": "2 clear paragraphs" },
    { "heading": "Chapter 3 title", "text": "2 clear paragraphs" }
  ]
}
`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": API_KEY
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json" }
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("No text returned from Gemini.");
  return JSON.parse(text);
}

// 3. Save the book as a .json file and update index.json
async function run() {
  const topic = await getTopic();
  console.log("Writing book about:", topic.title);

  const book = await generateBook(topic);
  const now = new Date();
  const id = `book-${now.getTime()}`;
  const fileName = `${id}.json`;

  const fullBook = {
    id,
    sourceTopic: topic.title,
    createdAt: now.toISOString(),
    ...book
  };

  fs.writeFileSync(path.join(BOOKS_DIR, fileName), JSON.stringify(fullBook, null, 2));

  // Add newest book to the top of index.json
  index.unshift({
    id,
    file: fileName,
    title: fullBook.title,
    category: fullBook.category || "Society",
    summary: fullBook.summary || "",
    sourceTopic: fullBook.sourceTopic,
    createdAt: fullBook.createdAt
  });

  fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2));
  console.log("Published:", fileName);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
