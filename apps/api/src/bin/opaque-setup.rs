//! Redirect stdout to a secret store for AUTH_OPAQUE_SETUP. All instances must share it.

use std::io::{self, Write};

fn main() -> io::Result<()> {
    writeln!(io::stdout(), "{}", habits_middleware::generate_setup())
}
