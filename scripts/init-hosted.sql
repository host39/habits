-- Give the application its own database without cluster administration rights.
\getenv password DB_PASSWORD
CREATE ROLE habits LOGIN PASSWORD :'password';
ALTER DATABASE habits OWNER TO habits;
