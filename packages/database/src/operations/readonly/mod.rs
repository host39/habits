mod grant;

pub(crate) use crate::operations::readonly::grant::role_name;
pub use crate::operations::readonly::grant::{GrantError, grant};
