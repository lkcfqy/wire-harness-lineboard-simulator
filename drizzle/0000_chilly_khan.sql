CREATE TABLE `simulator_snapshots` (
	`slot` text PRIMARY KEY NOT NULL,
	`sequence` integer NOT NULL,
	`payload` text NOT NULL,
	`checksum` text NOT NULL,
	`saved_at` integer NOT NULL
);
