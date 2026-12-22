-- ==========================================================================
-- SEED USERS (DEV)
-- ==========================================================================
-- Safe to run multiple times.
--
-- password_hash holds Argon2id hashes (the server verifies, never compares
-- plaintext). Dev passwords: admin@gmail.com / admin, test@gmail.com / test,
-- bercovici.adrian.simon@gmail.com / admin.

INSERT INTO users (email, name, picture, is_admin, is_active, is_verified, password_hash)
VALUES
  ('admin@gmail.com',                  'Admin',                  '', true,  true, true, '$argon2id$v=19$m=19456,t=2,p=1$xvZvQQ9OWoXzenz9BG7IRA$ncrcycaw1GX/ANCnj8GXIO6ifyuTLBo/BnhubuWAMhE'),
  ('test@gmail.com',                   'Test User',              '', false, true, true, '$argon2id$v=19$m=19456,t=2,p=1$9y6ZQD1G3YxvDXjc+HK9qA$CtsZjXIRStEMUOQSdegxrQll8VRhXd0DGCHuMhLGHUI'),
  ('bercovici.adrian.simon@gmail.com', 'Adrian Simon Bercovici', '', true,  true, true, '$argon2id$v=19$m=19456,t=2,p=1$xvZvQQ9OWoXzenz9BG7IRA$ncrcycaw1GX/ANCnj8GXIO6ifyuTLBo/BnhubuWAMhE')
ON CONFLICT (email) DO UPDATE
SET name          = EXCLUDED.name,
    is_admin      = EXCLUDED.is_admin,
    is_active     = EXCLUDED.is_active,
    is_verified   = EXCLUDED.is_verified,
    password_hash = EXCLUDED.password_hash;
