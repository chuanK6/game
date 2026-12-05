CREATE TABLE media_cleanup_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sources TEXT NOT NULL CHECK (json_valid(sources)),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE media_cleanup_objects (
  key TEXT PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES media_cleanup_tasks(id) ON DELETE CASCADE
);

-- A writer cannot attach an image while R2 deletion is in progress.
CREATE TRIGGER protect_game_images_insert BEFORE INSERT ON games
WHEN EXISTS (SELECT 1 FROM media_cleanup_objects WHERE instr(NEW.cover_url, key) > 0 OR instr(NEW.description, key) > 0)
BEGIN
  SELECT RAISE(ABORT, 'IMAGE_DELETION_PENDING');
END;

CREATE TRIGGER protect_game_images_update BEFORE UPDATE OF cover_url, description ON games
WHEN EXISTS (SELECT 1 FROM media_cleanup_objects WHERE instr(NEW.cover_url, key) > 0 OR instr(NEW.description, key) > 0)
BEGIN
  SELECT RAISE(ABORT, 'IMAGE_DELETION_PENDING');
END;

CREATE TRIGGER protect_announcement_images_insert BEFORE INSERT ON announcements
WHEN EXISTS (SELECT 1 FROM media_cleanup_objects WHERE instr(NEW.content, key) > 0)
BEGIN
  SELECT RAISE(ABORT, 'IMAGE_DELETION_PENDING');
END;

CREATE TRIGGER protect_announcement_images_update BEFORE UPDATE OF content ON announcements
WHEN EXISTS (SELECT 1 FROM media_cleanup_objects WHERE instr(NEW.content, key) > 0)
BEGIN
  SELECT RAISE(ABORT, 'IMAGE_DELETION_PENDING');
END;

CREATE TRIGGER protect_user_images_insert BEFORE INSERT ON users
WHEN EXISTS (SELECT 1 FROM media_cleanup_objects WHERE instr(NEW.avatar_url, key) > 0)
BEGIN
  SELECT RAISE(ABORT, 'IMAGE_DELETION_PENDING');
END;

CREATE TRIGGER protect_user_images_update BEFORE UPDATE OF avatar_url ON users
WHEN EXISTS (SELECT 1 FROM media_cleanup_objects WHERE instr(NEW.avatar_url, key) > 0)
BEGIN
  SELECT RAISE(ABORT, 'IMAGE_DELETION_PENDING');
END;

-- Capture image references in the same transaction as the physical deletion.
CREATE TRIGGER cleanup_deleted_game
BEFORE DELETE ON games
BEGIN
  INSERT INTO media_cleanup_tasks (sources) VALUES (json_array(OLD.cover_url, OLD.description));
  DELETE FROM feedback WHERE game_id = OLD.id;
END;

CREATE TRIGGER cleanup_deleted_announcement
BEFORE DELETE ON announcements
BEGIN
  INSERT INTO media_cleanup_tasks (sources) VALUES (json_array(OLD.content));
END;

CREATE TRIGGER cleanup_deleted_user
BEFORE DELETE ON users WHEN OLD.is_super = 0
BEGIN
  INSERT INTO media_cleanup_tasks (sources) VALUES (json_array(COALESCE(OLD.avatar_url, '')));
  DELETE FROM feedback WHERE user_id = OLD.id;
  DELETE FROM membership_orders WHERE user_id = OLD.id;
  DELETE FROM membership_changes WHERE user_id = OLD.id OR operator_id = OLD.id;
  UPDATE feedback SET handled_by = NULL WHERE handled_by = OLD.id;
  UPDATE membership_orders SET reviewed_by = NULL WHERE reviewed_by = OLD.id;
END;

-- Purge historical soft deletions before removing their markers.
DELETE FROM games WHERE deleted_at IS NOT NULL;
DELETE FROM users WHERE deleted_at IS NOT NULL;
DELETE FROM game_tags WHERE tag_id IN (SELECT id FROM tags WHERE deleted_at IS NOT NULL);
DELETE FROM tags WHERE deleted_at IS NOT NULL;
DELETE FROM categories WHERE deleted_at IS NOT NULL;

DROP TRIGGER protect_super_user;
DROP INDEX idx_users_management;
DROP INDEX idx_games_public_list;
DROP INDEX idx_games_category;
DROP INDEX idx_games_pinned_published;

ALTER TABLE users DROP COLUMN deleted_at;
ALTER TABLE games DROP COLUMN deleted_at;
ALTER TABLE categories DROP COLUMN deleted_at;
ALTER TABLE tags DROP COLUMN deleted_at;

CREATE INDEX idx_users_management ON users(role, status, created_at, id);
CREATE INDEX idx_games_public_list ON games(status, publish_at DESC);
CREATE INDEX idx_games_category ON games(category_id, status);
CREATE INDEX idx_games_pinned_published ON games(status, is_pinned DESC, publish_at DESC, id DESC);

CREATE TRIGGER protect_super_user
BEFORE UPDATE OF is_super, role, status ON users
WHEN OLD.is_super = 1 AND (NEW.is_super <> 1 OR NEW.role <> 'admin' OR NEW.status <> 'active')
BEGIN
  SELECT RAISE(ABORT, 'SUPER_USER_PROTECTED');
END;
