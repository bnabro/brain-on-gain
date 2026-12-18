-- People, keyed by Cognito's permanent user id ("sub"). No email or name is kept here:
-- Cognito holds those, so there is one place to update or delete them.
create table users (
    id text primary key,
    created_at timestamptz not null default now(),
    seen_at timestamptz not null default now()
);

-- What each person has finished, the same shape as site/progress.js keeps in the browser.
create table progress (
    user_id text primary key references users (id) on delete cascade,
    data jsonb not null,
    updated_at timestamptz not null default now()
);

-- Circuits people design and save. The document's shape belongs to the editor.
create table designs (
    id uuid primary key default gen_random_uuid(),
    user_id text not null references users (id) on delete cascade,
    name text not null check (length(name) between 1 and 100),
    doc jsonb not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index designs_by_user on designs (user_id, updated_at desc);
