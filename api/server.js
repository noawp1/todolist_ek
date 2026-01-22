import express from "express";
import pkg from "pg";
import path from "path";
import { fileURLToPath } from "url";

const { Pool } = pkg;

const app = express();
app.use(express.json());

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(express.static(path.join(__dirname, "public")));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

async function init() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS categories (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS todos (
      id BIGSERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      done BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      category_id BIGINT REFERENCES categories(id) ON UPDATE CASCADE ON DELETE SET NULL
    );
  `);

  await pool.query(`
    INSERT INTO categories (name) VALUES
      ('Einkaufen'),
      ('Lesen')
    ON CONFLICT (name) DO NOTHING;
  `);
}

function isValidId(x) {
  const n = Number(x);
  return Number.isInteger(n) && n > 0;
}

await init();

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  } catch {
    res.status(500).json({ ok: false });
  }
});

app.get("/api/categories", async (req, res) => {
  const { rows } = await pool.query("SELECT id, name FROM categories ORDER BY name");
  res.json(rows);
});

app.post("/api/categories", async (req, res) => {
  const name = (req.body?.name ?? "").trim();
  if (!name) return res.status(400).json({ error: "name is required" });

  const { rows } = await pool.query(
    "INSERT INTO categories (name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING id, name",
    [name]
  );

  if (rows.length === 0) return res.status(409).json({ error: "already exists" });
  res.status(201).json(rows[0]);
});

app.get("/api/todos", async (req, res) => {
  const { rows } = await pool.query(`
    SELECT t.id, t.title, t.done, t.created_at, t.category_id, c.name AS category
    FROM todos t
    LEFT JOIN categories c ON c.id = t.category_id
    ORDER BY t.id
  `);
  res.json(rows);
});

app.post("/api/todos", async (req, res) => {
  const title = (req.body?.title ?? "").trim();
  const category_id = req.body?.category_id ?? null;

  if (!title) return res.status(400).json({ error: "title is required" });

  let cid = null;
  if (category_id !== null && category_id !== "") {
    if (!isValidId(category_id)) return res.status(400).json({ error: "category_id must be a positive integer or null" });
    cid = Number(category_id);

    const check = await pool.query("SELECT 1 FROM categories WHERE id = $1", [cid]);
    if (check.rowCount === 0) return res.status(400).json({ error: "category_id does not exist" });
  }

  const { rows } = await pool.query(
    `INSERT INTO todos (title, category_id)
     VALUES ($1, $2)
     RETURNING id, title, done, created_at, category_id`,
    [title, cid]
  );

  res.status(201).json(rows[0]);
});

app.patch("/api/todos/:id/done", async (req, res) => {
  const id = req.params.id;
  if (!isValidId(id)) return res.status(400).json({ error: "invalid id" });

  const { rows } = await pool.query(
    "UPDATE todos SET done = true WHERE id = $1 RETURNING id, title, done, created_at, category_id",
    [Number(id)]
  );

  if (rows.length === 0) return res.status(404).json({ error: "not found" });
  res.json(rows[0]);
});

app.patch("/api/todos/:id", async (req, res) => {
  const id = req.params.id;
  if (!isValidId(id)) return res.status(400).json({ error: "invalid id" });

  const title = req.body?.title;
  const category_id = req.body?.category_id;

  if (title === undefined && category_id === undefined) {
    return res.status(400).json({ error: "nothing to update" });
  }

  const updates = [];
  const params = [];
  let idx = 1;

  if (title !== undefined) {
    const t = String(title).trim();
    if (!t) return res.status(400).json({ error: "title cannot be empty" });
    updates.push(`title = $${idx++}`);
    params.push(t);
  }

  if (category_id !== undefined) {
    if (category_id === null || category_id === "") {
      updates.push(`category_id = NULL`);
    } else {
      if (!isValidId(category_id)) return res.status(400).json({ error: "category_id must be a positive integer or null" });
      const cid = Number(category_id);
      const check = await pool.query("SELECT 1 FROM categories WHERE id = $1", [cid]);
      if (check.rowCount === 0) return res.status(400).json({ error: "category_id does not exist" });
      updates.push(`category_id = $${idx++}`);
      params.push(cid);
    }
  }

  params.push(Number(id));
  const sql = `UPDATE todos SET ${updates.join(", ")} WHERE id = $${idx} RETURNING id, title, done, created_at, category_id`;

  const { rows } = await pool.query(sql, params);
  if (rows.length === 0) return res.status(404).json({ error: "not found" });
  res.json(rows[0]);
});

app.delete("/api/todos/:id", async (req, res) => {
  const id = req.params.id;
  if (!isValidId(id)) return res.status(400).json({ error: "invalid id" });

  const result = await pool.query("DELETE FROM todos WHERE id = $1", [Number(id)]);
  if (result.rowCount === 0) return res.status(404).json({ error: "not found" });

  res.status(204).send();
});

app.use((err, req, res, next) => {
  res.status(500).json({ error: "internal server error" });
});

app.listen(3000, () => {
  console.log("Server running on http://localhost:3000");
});
