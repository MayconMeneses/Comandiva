CREATE TABLE `kitchen_device_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`deviceId` int NOT NULL,
	`parentId` int,
	`accessHash` varchar(64) NOT NULL,
	`refreshHash` varchar(64) NOT NULL,
	`accessExpiresAt` bigint unsigned NOT NULL,
	`expiresAt` bigint unsigned NOT NULL,
	`createdAt` bigint unsigned NOT NULL,
	`firstUsedAt` bigint unsigned,
	`replacedAt` bigint unsigned,
	CONSTRAINT `kitchen_device_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `kitchen_device_sessions_accessHash_unique` UNIQUE(`accessHash`),
	CONSTRAINT `kitchen_device_sessions_refreshHash_unique` UNIQUE(`refreshHash`)
);
--> statement-breakpoint
CREATE TABLE `kitchen_devices` (
	`id` int NOT NULL,
	`name` varchar(60) NOT NULL,
	`pairedAt` bigint unsigned NOT NULL,
	`revokedAt` bigint unsigned,
	CONSTRAINT `kitchen_devices_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `kitchen_pairings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`secretHash` varchar(64) NOT NULL,
	`masterRequestId` int NOT NULL,
	`createdAt` bigint unsigned NOT NULL,
	CONSTRAINT `kitchen_pairings_id` PRIMARY KEY(`id`),
	CONSTRAINT `kitchen_pairings_secretHash_unique` UNIQUE(`secretHash`)
);
--> statement-breakpoint
ALTER TABLE `kitchen_device_sessions` ADD CONSTRAINT `kitchen_device_sessions_deviceId_kitchen_devices_id_fk` FOREIGN KEY (`deviceId`) REFERENCES `kitchen_devices`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `kitchen_device_sessions_parent_idx` ON `kitchen_device_sessions` (`parentId`);--> statement-breakpoint
CREATE INDEX `kitchen_device_sessions_expires_idx` ON `kitchen_device_sessions` (`expiresAt`);--> statement-breakpoint
CREATE INDEX `kitchen_pairings_created_idx` ON `kitchen_pairings` (`createdAt`);