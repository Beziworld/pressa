<?php

declare(strict_types=1);

namespace Pressa;

/** A type of content. Written by scripts/reference.ts. */
final readonly class ContentType
{
    public function __construct(
        /** @var string Name used in addresses. */
        public string $name,
        /** @var string Name for people. */
        public string $label,
        /** @var list<string> Names of its taxonomies. */
        public array $taxonomies,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            name: $data['name'],
            label: $data['label'],
            taxonomies: $data['taxonomies'],
        );
    }
}
