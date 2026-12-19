CREATE TABLE `systems` (
	`key` varchar(32) NOT NULL,
	`name` varchar(80) NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	`supportEntryPath` varchar(120) NOT NULL DEFAULT '/suporte/entrar',
	`planReturnPath` varchar(120) NOT NULL DEFAULT '/admin/plano',
	`licenseRefreshPath` varchar(120) NOT NULL DEFAULT '/api/webhooks/license-refresh',
	`createdAt` bigint unsigned NOT NULL,
	`updatedAt` bigint unsigned NOT NULL,
	CONSTRAINT `systems_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
ALTER TABLE `plans` MODIFY COLUMN `key` varchar(40) NOT NULL;--> statement-breakpoint
ALTER TABLE `restaurants` ADD `systemKey` varchar(32) DEFAULT 'comandiva' NOT NULL;--> statement-breakpoint
ALTER TABLE `features` ADD `systemKey` varchar(32) DEFAULT 'comandiva' NOT NULL;--> statement-breakpoint
ALTER TABLE `plans` ADD `systemKey` varchar(32) DEFAULT 'comandiva' NOT NULL;--> statement-breakpoint
ALTER TABLE `platform_admins` ADD `systemAccess` text;--> statement-breakpoint
CREATE INDEX `restaurants_system_key_idx` ON `restaurants` (`systemKey`);;--> statement-breakpoint
INSERT IGNORE INTO `systems` (`key`, `name`, `active`, `supportEntryPath`, `planReturnPath`, `licenseRefreshPath`, `createdAt`, `updatedAt`) VALUES ('comandiva', 'Comandiva', true, '/suporte/entrar', '/admin/plano', '/api/webhooks/license-refresh', CAST(UNIX_TIMESTAMP(NOW(3)) * 1000 AS UNSIGNED), CAST(UNIX_TIMESTAMP(NOW(3)) * 1000 AS UNSIGNED)), ('tecnocel', 'Tecnocel', true, '/suporte/entrar', '/mensalidade', '/api/webhooks/license-refresh', CAST(UNIX_TIMESTAMP(NOW(3)) * 1000 AS UNSIGNED), CAST(UNIX_TIMESTAMP(NOW(3)) * 1000 AS UNSIGNED));