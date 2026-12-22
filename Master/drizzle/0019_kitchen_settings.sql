CREATE TABLE `restaurant_kitchen_settings` (
	`restaurantId` int NOT NULL,
	`tvAuthorized` boolean NOT NULL DEFAULT false,
	`isException` boolean NOT NULL DEFAULT false,
	`justification` varchar(500),
	`mode` enum('PRINT','TV','BOTH') NOT NULL DEFAULT 'PRINT',
	`authorizedAt` bigint unsigned,
	`authorizedByAdminId` int,
	`updatedAt` bigint unsigned NOT NULL,
	CONSTRAINT `restaurant_kitchen_settings_restaurantId` PRIMARY KEY(`restaurantId`)
);
