<?php

declare(strict_types=1);

namespace Pressa;

/** A file of the library. Written by scripts/reference.ts. */
final readonly class Media
{
    public function __construct(
        /** @var int Number. */
        public int $id,
        /** @var string Address of the file. */
        public string $url,
        /** @var string Title. */
        public string $title,
        /** @var string Text that stands for a picture. */
        public string $alt,
        /** @var string MIME type. */
        public string $type,
        /** @var int|null Width of a picture in pixels. */
        public ?int $width,
        /** @var int|null Height of a picture in pixels. */
        public ?int $height,
        /** @var int|null Number of the folder. */
        public ?int $folder,
        /** @var string `made` when a program has made it, `changed` when it was changed with one, otherwise empty. */
        public string $ai,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            url: $data['url'],
            title: $data['title'],
            alt: $data['alt'],
            type: $data['type'],
            width: $data['width'] ?? null,
            height: $data['height'] ?? null,
            folder: $data['folder'] ?? null,
            ai: $data['ai'],
        );
    }
}
