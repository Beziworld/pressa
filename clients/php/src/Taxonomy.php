<?php

declare(strict_types=1);

namespace Pressa;

/** A taxonomy. Written by scripts/reference.ts. */
final readonly class Taxonomy
{
    public function __construct(
        /** @var string Name used in addresses. */
        public string $name,
        /** @var string Name for people. */
        public string $label,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            name: $data['name'],
            label: $data['label'],
        );
    }
}
