CREATE TABLE `show_genres` (
	`kind` text NOT NULL,
	`show` text NOT NULL,
	`genre` text NOT NULL,
	`source` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`kind`, `show`)
);
