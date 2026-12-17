ALTER TABLE `support_sessions` ADD `mode` varchar(16) DEFAULT 'leitura' NOT NULL;--> statement-breakpoint
ALTER TABLE `support_sessions` ADD `reason` varchar(200);