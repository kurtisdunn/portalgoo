-- Seeds a throwaway MySQL for the integration tests: a monitoring-only user (the grants the docs recommend) and two schemas.
drop user if exists 'portalgoo_monitor'@'%';
create user 'portalgoo_monitor'@'%' identified by 'monitor-pw';
grant process, replication client, show databases on *.* to 'portalgoo_monitor'@'%';
drop database if exists app;
drop database if exists `my-shop`;
drop database if exists empty_one;
create database app;
create table app.items (id int primary key auto_increment, name varchar(200));
insert into app.items (name) values ('a'), ('b'), ('c');
create database `my-shop`;
create table `my-shop`.orders (id int primary key, total decimal(10,2));
create database empty_one;
