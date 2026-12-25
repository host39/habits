CREATE SEQUENCE habit_changes AS bigint MAXVALUE 9007199254740991;

CREATE TABLE habits (
    seq         bigint  NOT NULL DEFAULT nextval('habit_changes'),
    updated_at  bigint  NOT NULL CHECK (updated_at BETWEEN 0 AND 253402300799999),
    owner_id    uuid    NOT NULL REFERENCES auth.vaults (user_id) ON DELETE CASCADE,
    id          text    NOT NULL CHECK (char_length(id) BETWEEN 1 AND 200),
    data        jsonb,
    PRIMARY KEY (owner_id, id),
    CHECK (data IS NULL OR (
        jsonb_typeof(data) = 'object'
        AND data ?& ARRAY['kid', 'sealed']
        AND data - ARRAY['kid', 'sealed'] = '{}'
        AND jsonb_typeof(data->'kid') = 'string'
        AND jsonb_typeof(data->'sealed') = 'string'
    ))
);
CREATE UNIQUE INDEX habits_owner_seq ON habits (owner_id, seq);

CREATE TABLE completions (
    seq         bigint  NOT NULL DEFAULT nextval('habit_changes'),
    updated_at  bigint  NOT NULL CHECK (updated_at BETWEEN 0 AND 253402300799999),
    owner_id    uuid    NOT NULL REFERENCES auth.vaults (user_id) ON DELETE CASCADE,
    id          text    NOT NULL CHECK (char_length(id) BETWEEN 1 AND 200),
    data        jsonb,
    PRIMARY KEY (owner_id, id),
    CHECK (data IS NULL OR (
        jsonb_typeof(data) = 'object'
        AND data ?& ARRAY['kid', 'sealed']
        AND data - ARRAY['kid', 'sealed'] = '{}'
        AND jsonb_typeof(data->'kid') = 'string'
        AND jsonb_typeof(data->'sealed') = 'string'
    ))
);
CREATE UNIQUE INDEX completions_owner_seq ON completions (owner_id, seq);
