//! Registry of application tables and what the `readonly` role may read from them.
//!
//! Register each table as domains are added so readonly grants stay in sync. `migrate` revokes
//! `SELECT` on every table, then grants it back only for tables listed here.

/// A column the readonly role must not read, with the reason (for example a secret or token).
#[derive(Clone, Copy, Debug)]
pub struct OmittedColumn {
    pub name: &'static str,
    pub reason: &'static str,
}

#[derive(Clone, Copy, Debug)]
pub struct TableDoc {
    pub name: &'static str,
    pub summary: &'static str,
    pub omitted_columns: &'static [OmittedColumn],
}

pub const SCHEMA_OVERVIEW: &str = "Account-owned schedules and completion history.";

const OWNER: OmittedColumn = OmittedColumn {
    name: "owner_id",
    reason: "Account identity",
};
const ID: OmittedColumn = OmittedColumn {
    name: "id",
    reason: "Private client identifier",
};
const DATA: OmittedColumn = OmittedColumn {
    name: "data",
    reason: "Private account content",
};

pub const SCHEMA_TABLES: &[TableDoc] = &[
    TableDoc {
        name: "habits",
        summary: "Recurring habits and schedule revisions",
        omitted_columns: &[OWNER, ID, DATA],
    },
    TableDoc {
        name: "completions",
        summary: "Dated completion events",
        omitted_columns: &[
            OWNER,
            ID,
            DATA,
            OmittedColumn {
                name: "habit_id",
                reason: "Private habit identifier",
            },
        ],
    },
];
