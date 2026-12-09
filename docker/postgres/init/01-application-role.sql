-- Development credentials only. Use a secret manager and a separately provisioned role in every hosted environment.
CREATE ROLE akai_app WITH LOGIN PASSWORD 'local_app_only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT CONNECT ON DATABASE akai TO akai_app;
GRANT USAGE, CREATE ON SCHEMA public TO akai_app;
