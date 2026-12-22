CREATE SEQUENCE habit_changes AS bigint MAXVALUE 9007199254740991;

CREATE TABLE habits (
    seq         bigint  NOT NULL DEFAULT nextval('habit_changes'),
    updated_at  bigint  NOT NULL CHECK (updated_at BETWEEN 0 AND 253402300799999),
    owner_id    uuid    NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    id          text    NOT NULL CHECK (char_length(id) BETWEEN 1 AND 200),
    data        jsonb,
    PRIMARY KEY (owner_id, id),
    CHECK (data IS NULL OR (jsonb_typeof(data) = 'object' AND (data->>'id' IS NOT DISTINCT FROM id
           OR data ?& ARRAY['kid', 'sealed'] AND data - ARRAY['kid', 'sealed'] = '{}')))
);
CREATE UNIQUE INDEX habits_owner_seq ON habits (owner_id, seq);

CREATE TABLE completions (
    seq         bigint  NOT NULL DEFAULT nextval('habit_changes'),
    updated_at  bigint  NOT NULL CHECK (updated_at BETWEEN 0 AND 253402300799999),
    owner_id    uuid    NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    id          text    NOT NULL CHECK (char_length(id) BETWEEN 1 AND 200),
    -- Empty for a deleted or an encrypted completion.
    habit_id    text    GENERATED ALWAYS AS (data->>'habitId') STORED,
    data        jsonb,
    PRIMARY KEY (owner_id, id),
    FOREIGN KEY (owner_id, habit_id) REFERENCES habits (owner_id, id) ON DELETE CASCADE,
    CHECK (data IS NULL OR (jsonb_typeof(data) = 'object' AND (data->>'id' IS NOT DISTINCT FROM id
           AND data->>'habitId' IS NOT NULL AND data->>'day' IS NOT NULL AND data->>'recordedAt' IS NOT NULL
           OR data ?& ARRAY['kid', 'sealed'] AND data - ARRAY['kid', 'sealed'] = '{}')))
);
CREATE UNIQUE INDEX completions_owner_seq ON completions (owner_id, seq);
CREATE INDEX completions_habit ON completions (owner_id, habit_id, (data->>'day')) WHERE data IS NOT NULL;
