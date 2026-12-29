<?php

declare(strict_types=1);

namespace Pressa;

/** What is known about a file. Properties left out stay as they are. Written by scripts/reference.ts. */
final readonly class MediaInput
{
    public function __construct(
        /** @var string|null Title. */
        public ?string $title,
        /** @var string|null Text that stands for a picture. */
        public ?string $alt,
        /** @var string|null Caption shown under it. */
        public ?string $caption,
        /** @var string|null Author. */
        public ?string $credit,
        /** @var string|null Licence. */
        public ?string $license,
        /** @var string|null Where it comes from. */
        public ?string $source_url,
        /** @var int|null Number of the folder; 0 takes the file out of folders. */
        public ?int $folder,
        /** @var string|null `made`, `changed` or empty. */
        public ?string $ai,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            title: $data['title'] ?? null,
            alt: $data['alt'] ?? null,
            caption: $data['caption'] ?? null,
            credit: $data['credit'] ?? null,
            license: $data['license'] ?? null,
            source_url: $data['source_url'] ?? null,
            folder: $data['folder'] ?? null,
            ai: $data['ai'] ?? null,
        );
    }
}
