-- One row per record: a user, a login session, a tournament, a registration (pair) or a solo sign-up.
-- `data` is the record as the app uses it; `seq` keeps the order they were added in. See lib/pgstore.js.
CREATE TABLE records (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  data JSONB NOT NULL,
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (kind, id)
);
