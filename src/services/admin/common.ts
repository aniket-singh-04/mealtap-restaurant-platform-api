import type { PaginatedAdminResponse } from "../../types/admin.types";

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

export const parsePagination = (input: {
  page?: string | number | null;
  limit?: string | number | null;
}) => {
  const parsedPage = Number(input.page ?? DEFAULT_PAGE);
  const parsedLimit = Number(input.limit ?? DEFAULT_LIMIT);

  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : DEFAULT_PAGE;
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
    ? Math.min(Math.floor(parsedLimit), MAX_LIMIT)
    : DEFAULT_LIMIT;

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
};

export const buildRegex = (value?: string | null) => {
  if (!value?.trim()) return null;
  const escaped = value.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escaped, "i");
};

export const buildPaginatedResponse = <T,>(
  items: T[],
  page: number,
  limit: number,
  total: number,
): PaginatedAdminResponse<T> => ({
  items,
  pagination: {
    page,
    limit,
    total,
    totalPages: Math.max(Math.ceil(total / limit), 1),
  },
});
