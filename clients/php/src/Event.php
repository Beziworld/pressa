<?php

declare(strict_types=1);

namespace Pressa;

/** Something that has changed. Written by scripts/reference.ts. */
final readonly class Event
{
    public function __construct(
        /** @var int Number, always growing. */
        public int $id,
        /** @var string `content.published`, `content.updated`, `content.removed`, `menu.updated`, `settings.updated` or `media.replaced`. */
        public string $name,
        /** @var array<string, mixed> What it was: for content the number, type, title, slug, language, url and version. */
        public array $data,
        /** @var \DateTimeImmutable When. */
        public \DateTimeImmutable $at,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            name: $data['name'],
            data: $data['data'],
            at: new \DateTimeImmutable($data['at']),
        );
    }
}
