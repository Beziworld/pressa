<?php

declare(strict_types=1);

namespace Pressa;

/** A change of a comment. Written by scripts/reference.ts. */
final readonly class CommentChange
{
    public function __construct(
        /** @var string|null `approved`, `pending`, `spam` or `trash`. */
        public ?string $status,
        /** @var string|null Corrected text. */
        public ?string $content,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            status: $data['status'] ?? null,
            content: $data['content'] ?? null,
        );
    }
}
