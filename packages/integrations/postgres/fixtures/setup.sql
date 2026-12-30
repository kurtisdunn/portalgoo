-- Seeds a throwaway Postgres for the integration tests: a monitoring-only role and two small databases.
drop database if exists app;
drop database if exists "auth-db";
drop role if exists portalgoo_monitor;
create role portalgoo_monitor login password 'monitor-pw';
grant pg_monitor to portalgoo_monitor;
create database app;
create database "auth-db";
