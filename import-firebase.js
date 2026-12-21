import fs from "fs";
import path from "path";

const PROJECT_ID = "graycopies-815ca";
const COLLECTION = "graycopies_books";
const API_KEY = "AIzaSyDcvGO2ALOoTpIG1X93GpeI5o8jy6ezyLo";

const BOOKS_DIR = path.join("graycopies", "books");
const INDEX_FILE = path.join(BOOKS_DIR, "index.json");

fs.mkdirSync(BOOKS_DIR, { recursive: true });

let index = [];
if (fs.existsSync(INDEX_FILE)) {
  try {
    index = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
  } catch {
    index = [];
  }
}

// Convert Firestore REST format into normal JSON
function decodeValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) {
    return (v.arrayValue.values || []).map(decodeValue);
  }
  if ("mapValue" in v) {
    const out = {};
    const fields = v.mapValue.fields || {};
    for (const key of Object.keys(fields)) {
      out[key] = decodeValue(fields[key]);
    }
    return out;
  }
  return null;
}

function decodeDoc(doc) {
  const fields = doc.fields || {};
  const obj = {};
  for (const key of Object.keys(fields)) {
    obj[key] = decodeValue(fields[key]);
  }
  const docId = doc.name.split("/").pop();
  if (!obj.id) obj.id = docId;
  return obj;
}

async function fetchAllBooks() {
  let all = [];
  let pageToken = "";

  while (true) {
    const url =
      `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/${COLLECTION}` +
      `?pageSize=300&key=${API_KEY}` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");

    const res = await fetch(url);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Firebase error (${res.status}): ${txt}`);
    }

    const data = await res.json();
    const docs = data.documents || [];
    all.push(...docs.map(decodeDoc));

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return all;
}

async function run() {
  console.log("Fetching old books from Firebase...");
  const books = await fetchAllBooks();
  console.log(`Found ${books.length} books in Firebase.`);

  const existingIds = new Set(index.map((item) => String(item.id)));
  let added = 0;

  for (const book of books) {
    const safeId = String(book.id).replace(/[^a-zA-Z0-9_-]/g, "_");
    const fileName = `${safeId}.json`;

    fs.writeFileSync(
      path.join(BOOKS_DIR, fileName),
      JSON.stringify(book, null, 2)
    );

    if (!existingIds.has(String(book.id))) {
      index.push({
        id: book.id,
        file: fileName,
        title: book.title || "Untitled",
        subtitle: book.subtitle || "",
        category: book.category || "Society",
        coverImage: book.coverImage || "",
        gradient: book.gradient || "",
        partsCount: Array.isArray(book.parts) ? book.parts.length : 1,
        chaptersCount: Array.isArray(book.parts)
          ? book.parts.reduce((s, p) => s + (p.chapters?.length || 0), 0)
          : 0,
        updatedAt: book.updatedAt || Date.now()
      });
      existingIds.add(String(book.id));
      added++;
    }
  }

  // Sort newest first
  index.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2));

  console.log(`Done! Saved ${books.length} files and added ${added} new entries to index.json.`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
