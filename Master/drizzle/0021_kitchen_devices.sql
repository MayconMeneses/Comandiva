CREATE TABLE `kitchen_devices` (
	`id` int AUTO_INCREMENT NOT NULL,
	`restaurantId` int NOT NULL,
	`name` varchar(60) NOT NULL,
	`station` varchar(60),
	`deviceInfo` varchar(200),
	`pairedAt` bigint unsigned NOT NULL,
	`pairedByAdminId` int NOT NULL,
	`lastSeenAt` bigint unsigned,
	`revokedAt` bigint unsigned,
	`unlinkedAt` bigint unsigned,
	`updatedAt` bigint unsigned NOT NULL,
	CONSTRAINT `kitchen_devices_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `kitchen_pairing_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`restaurantId` int NOT NULL,
	`codeHash` varchar(64) NOT NULL,
	`status` enum('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
	`deviceInfo` varchar(200),
	`deviceId` int,
	`expiresAt` bigint unsigned NOT NULL,
	`createdAt` bigint unsigned NOT NULL,
	`updatedAt` bigint unsigned NOT NULL,
	CONSTRAINT `kitchen_pairing_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `kitchen_pairing_requests_codeHash_unique` UNIQUE(`codeHash`)
);
--> statement-breakpoint
CREATE INDEX `kitchen_devices_restaurant_idx` ON `kitchen_devices` (`restaurantId`,`unlinkedAt`);--> statement-breakpoint
CREATE INDEX `kitchen_pairing_restaurant_status_idx` ON `kitchen_pairing_requests` (`restaurantId`,`status`);--> statement-breakpoint
CREATE INDEX `kitchen_pairing_expires_idx` ON `kitchen_pairing_requests` (`expiresAt`);