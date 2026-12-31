// All D1 access lives here. Every query is a prepared statement; multi-row
// mutations run in a D1 batch (atomic). D1 does not enforce ON DELETE CASCADE
// unless foreign keys are enabled, so child rows are deleted explicitly.

export function nowIso() {
  return new Date().toISOString();
}

// ---------- groups ----------

export async function getGroup(db, id) {
  return db.prepare('SELECT * FROM groups WHERE id = ?1').bind(id).first();
}

export async function createGroup(db, g) {
  await db
    .prepare(
      `INSERT INTO groups (id, name, budget, exchange_date, description, admin_token_hash, status, created_at,
                           organizer_email, draw_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open', ?7, ?8, ?9)`,
    )
    .bind(
      g.id,
      g.name,
      g.budget,
      g.exchangeDate,
      g.description,
      g.adminTokenHash,
      g.createdAt,
      g.organizerEmail ?? null,
      g.drawAt ?? null,
    )
    .run();
  return getGroup(db, g.id);
}

/** fields: subset of {name, budget, exchange_date, description, organizer_email, draw_at} (DB column names). */
export async function updateGroup(db, id, fields) {
  const cols = Object.keys(fields);
  if (cols.length === 0) return getGroup(db, id);
  const sets = cols.map((c, i) => `${c} = ?${i + 2}`).join(', ');
  await db
    .prepare(`UPDATE groups SET ${sets} WHERE id = ?1`)
    .bind(id, ...cols.map((c) => fields[c]))
    .run();
  return getGroup(db, id);
}

export async function deleteGroup(db, id) {
  await db.batch([
    db.prepare('DELETE FROM gifts WHERE group_id = ?1').bind(id),
    db.prepare('DELETE FROM messages WHERE group_id = ?1').bind(id),
    db.prepare('DELETE FROM exclusions WHERE group_id = ?1').bind(id),
    db.prepare('DELETE FROM participants WHERE group_id = ?1').bind(id),
    db.prepare('DELETE FROM groups WHERE id = ?1').bind(id),
  ]);
}

// ---------- participants ----------

export async function countParticipants(db, groupId) {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM participants WHERE group_id = ?1')
    .bind(groupId)
    .first();
  return row ? Number(row.n) : 0;
}

export async function listParticipantsPublic(db, groupId) {
  const { results } = await db
    .prepare('SELECT id, name FROM participants WHERE group_id = ?1 ORDER BY created_at, id')
    .bind(groupId)
    .all();
  return results;
}

export async function listParticipantsAdmin(db, groupId) {
  const { results } = await db
    .prepare(
      `SELECT id, name, wishlist, email, notified_at, created_at FROM participants
       WHERE group_id = ?1 ORDER BY created_at, id`,
    )
    .bind(groupId)
    .all();
  return results;
}

export async function listParticipantIds(db, groupId) {
  const { results } = await db
    .prepare('SELECT id FROM participants WHERE group_id = ?1')
    .bind(groupId)
    .all();
  return results.map((r) => r.id);
}

/** Lookup by normalized name key (see validate.nameKey); case-folding happens in JS. */
export async function findParticipantByNameKey(db, groupId, nameKey) {
  return db
    .prepare('SELECT id FROM participants WHERE group_id = ?1 AND name_key = ?2')
    .bind(groupId, nameKey)
    .first();
}

/**
 * Inserts only while the group is still open (the status check and the insert
 * happen in one statement, so a concurrent draw cannot slip in between).
 * Returns the new row, or null when the group was no longer open.
 * Throws on UNIQUE violations (duplicate name key), which the caller maps to 409.
 */
export async function createParticipant(db, p) {
  const res = await db
    .prepare(
      `INSERT INTO participants (id, group_id, name, name_key, wishlist, token_hash, created_at, email)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
       WHERE EXISTS (SELECT 1 FROM groups WHERE id = ?2 AND status = 'open')`,
    )
    .bind(p.id, p.groupId, p.name, p.nameKey, p.wishlist, p.tokenHash, p.createdAt, p.email ?? null)
    .run();
  if (!res.meta || res.meta.changes === 0) return null;
  return getParticipantById(db, p.groupId, p.id);
}

export async function getParticipantById(db, groupId, pid) {
  return db
    .prepare('SELECT * FROM participants WHERE group_id = ?1 AND id = ?2')
    .bind(groupId, pid)
    .first();
}

/**
 * A participant is identified by the token from the join page (token_hash) or
 * by the fresh token emailed after the draw (email_token_hash). The caller
 * re-checks the match with a constant-time compare.
 */
export async function getParticipantByTokenHash(db, groupId, tokenHash) {
  return db
    .prepare(
      'SELECT * FROM participants WHERE group_id = ?1 AND (token_hash = ?2 OR email_token_hash = ?2)',
    )
    .bind(groupId, tokenHash)
    .first();
}

/** Participants who left an email (for the draw notification). */
export async function listParticipantsWithEmail(db, groupId) {
  const { results } = await db
    .prepare(
      `SELECT id, name, email FROM participants
       WHERE group_id = ?1 AND email IS NOT NULL AND email <> '' ORDER BY created_at, id`,
    )
    .bind(groupId)
    .all();
  return results;
}

/** Store the hash of the fresh token that goes into the draw email. */
export async function setEmailTokenHash(db, groupId, pid, hash) {
  await db
    .prepare('UPDATE participants SET email_token_hash = ?3 WHERE group_id = ?1 AND id = ?2')
    .bind(groupId, pid, hash)
    .run();
}

export async function markNotified(db, groupId, pid, at) {
  await db
    .prepare('UPDATE participants SET notified_at = ?3 WHERE group_id = ?1 AND id = ?2')
    .bind(groupId, pid, at)
    .run();
}

/** Who is gifting to `gifteeId`? */
export async function getSantaOf(db, groupId, gifteeId) {
  return db
    .prepare('SELECT * FROM participants WHERE group_id = ?1 AND giftee_id = ?2')
    .bind(groupId, gifteeId)
    .first();
}

/** fields: subset of {name, name_key, wishlist, email}. */
export async function updateParticipant(db, groupId, pid, fields) {
  const cols = Object.keys(fields);
  if (cols.length === 0) return getParticipantById(db, groupId, pid);
  const sets = cols.map((c, i) => `${c} = ?${i + 3}`).join(', ');
  await db
    .prepare(`UPDATE participants SET ${sets} WHERE group_id = ?1 AND id = ?2`)
    .bind(groupId, pid, ...cols.map((c) => fields[c]))
    .run();
  return getParticipantById(db, groupId, pid);
}

export async function deleteParticipant(db, groupId, pid) {
  await db.batch([
    db
      .prepare('DELETE FROM gifts WHERE group_id = ?1 AND (santa_id = ?2 OR giftee_id = ?2)')
      .bind(groupId, pid),
    db
      .prepare('DELETE FROM exclusions WHERE group_id = ?1 AND (a_id = ?2 OR b_id = ?2)')
      .bind(groupId, pid),
    db
      .prepare('DELETE FROM messages WHERE group_id = ?1 AND (santa_id = ?2 OR giftee_id = ?2)')
      .bind(groupId, pid),
    db.prepare('DELETE FROM participants WHERE group_id = ?1 AND id = ?2').bind(groupId, pid),
  ]);
}

// ---------- exclusions ----------

export async function countExclusions(db, groupId) {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM exclusions WHERE group_id = ?1')
    .bind(groupId)
    .first();
  return row ? Number(row.n) : 0;
}

export async function getExclusions(db, groupId) {
  const { results } = await db
    .prepare('SELECT a_id, b_id FROM exclusions WHERE group_id = ?1 ORDER BY a_id, b_id')
    .bind(groupId)
    .all();
  return results.map((r) => ({ aId: r.a_id, bId: r.b_id }));
}

/** Replace the whole exclusion set atomically. pairs: [{aId,bId}] */
export async function replaceExclusions(db, groupId, pairs) {
  const stmts = [db.prepare('DELETE FROM exclusions WHERE group_id = ?1').bind(groupId)];
  const ins = db.prepare('INSERT INTO exclusions (group_id, a_id, b_id) VALUES (?1, ?2, ?3)');
  for (const { aId, bId } of pairs) stmts.push(ins.bind(groupId, aId, bId));
  await db.batch(stmts);
  return getExclusions(db, groupId);
}

// ---------- draw ----------

/**
 * assignments: Map<santaId, gifteeId>. Writes giftee_id for all and flips status.
 *
 * The whole batch is one transaction and every statement is guarded, so the
 * draw only lands when: the group is still open, nobody has a giftee yet, the
 * participant set is exactly the one the draw was computed for (same count,
 * every santa and giftee still present). A concurrent join/remove or a second
 * draw makes the guards fail and nothing (or a partial set that is rolled back
 * below) is written. Returns {ok, group}.
 */
export async function applyDraw(db, groupId, assignments, drawnAt) {
  const n = assignments.size;
  const upd = db.prepare(
    `UPDATE participants SET giftee_id = ?3
     WHERE group_id = ?1 AND id = ?2 AND giftee_id IS NULL
       AND EXISTS (SELECT 1 FROM participants WHERE group_id = ?1 AND id = ?3)
       AND (SELECT status FROM groups WHERE id = ?1) = 'open'
       AND (SELECT COUNT(*) FROM participants WHERE group_id = ?1) = ?4`,
  );
  const stmts = [];
  for (const [santaId, gifteeId] of assignments) stmts.push(upd.bind(groupId, santaId, gifteeId, n));
  stmts.push(
    db
      .prepare(
        `UPDATE groups SET status = 'drawn', drawn_at = ?2
         WHERE id = ?1 AND status = 'open'
           AND (SELECT COUNT(*) FROM participants WHERE group_id = ?1) = ?3
           AND (SELECT COUNT(*) FROM participants WHERE group_id = ?1 AND giftee_id IS NOT NULL) = ?3`,
      )
      .bind(groupId, drawnAt, n),
  );
  const results = await db.batch(stmts);
  const ok = results.length === stmts.length && results.every((r) => r && r.meta && r.meta.changes === 1);
  if (!ok) {
    // Undo any partial assignment, but only while the group is still open
    // (never touch assignments written by a draw that did succeed).
    await db
      .prepare(
        `UPDATE participants SET giftee_id = NULL
         WHERE group_id = ?1 AND (SELECT status FROM groups WHERE id = ?1) = 'open'`,
      )
      .bind(groupId)
      .run();
  }
  return { ok, group: await getGroup(db, groupId) };
}

// ---------- retention ----------

/**
 * Delete groups whose event is long over: exchange date (if any) before
 * `cutoffDate` (YYYY-MM-DD) and created/drawn before `cutoffIso`.
 * Bounded per run; returns the number of groups removed.
 */
export async function purgeExpiredGroups(db, cutoffDate, cutoffIso, limit = 200) {
  const { results } = await db
    .prepare(
      `SELECT id FROM groups
       WHERE (exchange_date IS NULL OR exchange_date < ?1)
         AND created_at < ?2
         AND (drawn_at IS NULL OR drawn_at < ?2)
       ORDER BY created_at
       LIMIT ?3`,
    )
    .bind(cutoffDate, cutoffIso, limit)
    .all();
  const fileKeys = [];
  for (const row of results) {
    fileKeys.push(...(await listGroupGiftFileKeys(db, row.id)));
    await deleteGroup(db, row.id);
  }
  return { count: results.length, fileKeys };
}

export async function resetDraw(db, groupId) {
  await db.batch([
    db.prepare('DELETE FROM gifts WHERE group_id = ?1').bind(groupId),
    db.prepare('DELETE FROM messages WHERE group_id = ?1').bind(groupId),
    db
      .prepare(
        'UPDATE participants SET giftee_id = NULL, email_token_hash = NULL, notified_at = NULL WHERE group_id = ?1',
      )
      .bind(groupId),
    db.prepare("UPDATE groups SET status = 'open', drawn_at = NULL WHERE id = ?1").bind(groupId),
  ]);
  return getGroup(db, groupId);
}

// ---------- automatic draw ----------

/** Open groups whose scheduled draw day (UTC) has arrived. */
export async function listGroupsDueForDraw(db, today, limit = 200) {
  const { results } = await db
    .prepare(
      `SELECT * FROM groups
       WHERE status = 'open' AND draw_at IS NOT NULL AND draw_at <= ?1
       ORDER BY draw_at, created_at
       LIMIT ?2`,
    )
    .bind(today, limit)
    .all();
  return results;
}

/** Switch a group back to manual draw (used when the automatic draw cannot run). */
export async function cancelAutoDraw(db, groupId) {
  await db
    .prepare("UPDATE groups SET draw_at = NULL WHERE id = ?1 AND status = 'open'")
    .bind(groupId)
    .run();
  return getGroup(db, groupId);
}

// ---------- messages ----------

export async function listMessages(db, groupId, santaId, gifteeId) {
  const { results } = await db
    .prepare(
      `SELECT id, from_role, body, created_at FROM messages
       WHERE group_id = ?1 AND santa_id = ?2 AND giftee_id = ?3
       ORDER BY id`,
    )
    .bind(groupId, santaId, gifteeId)
    .all();
  return results;
}

export async function countMessages(db, groupId, santaId, gifteeId) {
  const row = await db
    .prepare(
      'SELECT COUNT(*) AS n FROM messages WHERE group_id = ?1 AND santa_id = ?2 AND giftee_id = ?3',
    )
    .bind(groupId, santaId, gifteeId)
    .first();
  return row ? Number(row.n) : 0;
}

export async function insertMessage(db, m) {
  const row = await db
    .prepare(
      `INSERT INTO messages (group_id, santa_id, giftee_id, from_role, body, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       RETURNING id, from_role, body, created_at`,
    )
    .bind(m.groupId, m.santaId, m.gifteeId, m.fromRole, m.body, m.createdAt)
    .first();
  return row;
}

// ---------- gifts ----------

export async function getGiftById(db, groupId, giftId) {
  return db
    .prepare('SELECT * FROM gifts WHERE group_id = ?1 AND id = ?2')
    .bind(groupId, giftId)
    .first();
}

export async function getGiftBySanta(db, groupId, santaId) {
  return db
    .prepare('SELECT * FROM gifts WHERE group_id = ?1 AND santa_id = ?2')
    .bind(groupId, santaId)
    .first();
}

export async function getGiftByGiftee(db, groupId, gifteeId) {
  return db
    .prepare('SELECT * FROM gifts WHERE group_id = ?1 AND giftee_id = ?2')
    .bind(groupId, gifteeId)
    .first();
}

export async function getGiftByTokenHash(db, groupId, tokenHash) {
  return db
    .prepare(
      'SELECT * FROM gifts WHERE group_id = ?1 AND (token_hash = ?2 OR email_token_hash = ?2)',
    )
    .bind(groupId, tokenHash)
    .first();
}

/**
 * Inserts a gift only while the group is drawn and the santa->giftee pair matches.
 * Returns the new row, or null if the group is no longer drawn.
 * Throws on UNIQUE violation if this santa already sent a gift.
 */
export async function listGroupGiftFileKeys(db, groupId) {
  const { results } = await db
    .prepare('SELECT file_key FROM gifts WHERE group_id = ?1 AND file_key IS NOT NULL')
    .bind(groupId)
    .all();
  return results.map((r) => r.file_key).filter(Boolean);
}

export async function listParticipantGiftFileKeys(db, groupId, pid) {
  const { results } = await db
    .prepare(
      'SELECT file_key FROM gifts WHERE group_id = ?1 AND (santa_id = ?2 OR giftee_id = ?2) AND file_key IS NOT NULL',
    )
    .bind(groupId, pid)
    .all();
  return results.map((r) => r.file_key).filter(Boolean);
}

export async function listTreeGiftFileKeys(db, treeId) {
  const { results } = await db
    .prepare('SELECT file_key FROM tree_gifts WHERE tree_id = ?1 AND file_key IS NOT NULL')
    .bind(treeId)
    .all();
  return results.map((r) => r.file_key).filter(Boolean);
}

export async function createGift(db, g) {
  const res = await db
    .prepare(
      `INSERT INTO gifts (id, group_id, santa_id, giftee_id, token_hash, title, message, gift_url, wrap_style,
                          file_key, file_name, file_type, file_size, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15
       WHERE EXISTS (SELECT 1 FROM groups WHERE id = ?2 AND status = 'drawn')`,
    )
    .bind(
      g.id,
      g.groupId,
      g.santaId,
      g.gifteeId,
      g.tokenHash,
      g.title ?? null,
      g.message,
      g.giftUrl ?? null,
      g.wrapStyle || 'crimson',
      g.fileKey ?? null,
      g.fileName ?? null,
      g.fileType ?? null,
      g.fileSize ?? null,
      g.createdAt,
      g.updatedAt,
    )
    .run();
  if (!res.meta || res.meta.changes === 0) return null;
  return getGiftById(db, g.groupId, g.id);
}

/** fields: subset of {title, message, gift_url, wrap_style, updated_at}. */
export async function updateGift(db, groupId, giftId, fields) {
  const cols = Object.keys(fields);
  if (cols.length === 0) return getGiftById(db, groupId, giftId);
  const sets = cols.map((c, i) => `${c} = ?${i + 3}`).join(', ');
  await db
    .prepare(`UPDATE gifts SET ${sets} WHERE group_id = ?1 AND id = ?2`)
    .bind(groupId, giftId, ...cols.map((c) => fields[c]))
    .run();
  return getGiftById(db, groupId, giftId);
}

export async function setGiftEmailTokenHash(db, groupId, giftId, hash, updatedAt) {
  await db
    .prepare(
      'UPDATE gifts SET email_token_hash = ?3, updated_at = ?4 WHERE group_id = ?1 AND id = ?2',
    )
    .bind(groupId, giftId, hash, updatedAt)
    .run();
  return getGiftById(db, groupId, giftId);
}

export async function markGiftEmailed(db, groupId, giftId, at) {
  await db
    .prepare('UPDATE gifts SET emailed_at = ?3 WHERE group_id = ?1 AND id = ?2')
    .bind(groupId, giftId, at)
    .run();
  return getGiftById(db, groupId, giftId);
}

export async function markGiftOpened(db, groupId, giftId, at) {
  await db
    .prepare(
      'UPDATE gifts SET opened_at = COALESCE(opened_at, ?3) WHERE group_id = ?1 AND id = ?2',
    )
    .bind(groupId, giftId, at)
    .run();
  return getGiftById(db, groupId, giftId);
}

// ---------- standalone gift trees ("Under the Tree" showcase) ----------

export async function getGiftTree(db, id) {
  return db.prepare('SELECT * FROM gift_trees WHERE id = ?1').bind(id).first();
}

export async function listTreeGifts(db, treeId) {
  const { results } = await db
    .prepare('SELECT * FROM tree_gifts WHERE tree_id = ?1 ORDER BY position, id')
    .bind(treeId)
    .all();
  return results;
}

export async function getTreeGiftById(db, treeId, giftId) {
  return db
    .prepare('SELECT * FROM tree_gifts WHERE tree_id = ?1 AND id = ?2')
    .bind(treeId, giftId)
    .first();
}

export async function createGiftTree(db, tree, gifts) {
  const stmts = [
    db
      .prepare(
        `INSERT INTO gift_trees (id, title, subtitle, view_token_hash, edit_token_hash, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        tree.id,
        tree.title,
        tree.subtitle ?? null,
        tree.viewTokenHash,
        tree.editTokenHash,
        tree.createdAt,
        tree.updatedAt,
      ),
  ];
  const ins = db.prepare(
    `INSERT INTO tree_gifts
       (id, tree_id, position, recipient_name, sender_name, title, message, gift_code, gift_url, wrap_style,
        file_key, file_name, file_type, file_size, created_at, updated_at, opened_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`,
  );
  gifts.forEach((g, idx) => {
    stmts.push(
      ins.bind(
        g.id,
        tree.id,
        idx,
        g.recipientName,
        g.senderName ?? null,
        g.title ?? null,
        g.message,
        g.giftCode ?? null,
        g.giftUrl ?? null,
        g.wrapStyle || 'crimson',
        g.fileKey ?? null,
        g.fileName ?? null,
        g.fileType ?? null,
        g.fileSize ?? null,
        g.createdAt,
        g.updatedAt,
        g.openedAt ?? null,
      ),
    );
  });
  await db.batch(stmts);
  return { tree: await getGiftTree(db, tree.id), gifts: await listTreeGifts(db, tree.id) };
}

export async function updateGiftTree(db, treeId, { title, subtitle, updatedAt }, gifts) {
  const stmts = [
    db
      .prepare('UPDATE gift_trees SET title = ?2, subtitle = ?3, updated_at = ?4 WHERE id = ?1')
      .bind(treeId, title, subtitle ?? null, updatedAt),
    db.prepare('DELETE FROM tree_gifts WHERE tree_id = ?1').bind(treeId),
  ];
  const ins = db.prepare(
    `INSERT INTO tree_gifts
       (id, tree_id, position, recipient_name, sender_name, title, message, gift_code, gift_url, wrap_style,
        file_key, file_name, file_type, file_size, created_at, updated_at, opened_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`,
  );
  gifts.forEach((g, idx) => {
    stmts.push(
      ins.bind(
        g.id,
        treeId,
        idx,
        g.recipientName,
        g.senderName ?? null,
        g.title ?? null,
        g.message,
        g.giftCode ?? null,
        g.giftUrl ?? null,
        g.wrapStyle || 'crimson',
        g.fileKey ?? null,
        g.fileName ?? null,
        g.fileType ?? null,
        g.fileSize ?? null,
        g.createdAt,
        g.updatedAt,
        g.openedAt ?? null,
      ),
    );
  });
  await db.batch(stmts);
  return { tree: await getGiftTree(db, treeId), gifts: await listTreeGifts(db, treeId) };
}

export async function markTreeGiftOpened(db, treeId, giftId, at) {
  await db
    .prepare(
      'UPDATE tree_gifts SET opened_at = COALESCE(opened_at, ?3) WHERE tree_id = ?1 AND id = ?2',
    )
    .bind(treeId, giftId, at)
    .run();
  return getTreeGiftById(db, treeId, giftId);
}

export async function resetGiftTreeOpened(db, treeId, updatedAt) {
  await db.batch([
    db.prepare('UPDATE tree_gifts SET opened_at = NULL WHERE tree_id = ?1').bind(treeId),
    db.prepare('UPDATE gift_trees SET updated_at = ?2 WHERE id = ?1').bind(treeId, updatedAt),
  ]);
  return { tree: await getGiftTree(db, treeId), gifts: await listTreeGifts(db, treeId) };
}

export async function deleteGiftTree(db, treeId) {
  await db.batch([
    db.prepare('DELETE FROM tree_gifts WHERE tree_id = ?1').bind(treeId),
    db.prepare('DELETE FROM gift_trees WHERE id = ?1').bind(treeId),
  ]);
}

export async function purgeExpiredTrees(db, cutoffIso, limit = 200) {
  const { results } = await db
    .prepare('SELECT id FROM gift_trees WHERE updated_at < ?1 ORDER BY updated_at LIMIT ?2')
    .bind(cutoffIso, limit)
    .all();
  const fileKeys = [];
  for (const row of results) {
    fileKeys.push(...(await listTreeGiftFileKeys(db, row.id)));
    await deleteGiftTree(db, row.id);
  }
  return { count: results.length, fileKeys };
}
