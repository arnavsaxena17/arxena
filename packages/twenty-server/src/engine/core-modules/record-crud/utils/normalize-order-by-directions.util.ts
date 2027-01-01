import { isObject, isString } from '@sniptt/guards';
import { OrderByDirection } from 'twenty-shared/types';

const DIRECTION_BY_SHORT_FORM: Record<string, OrderByDirection> = {
  asc: OrderByDirection.AscNullsFirst,
  desc: OrderByDirection.DescNullsLast,
};

// Models often write SQL's asc and desc. Anything else is left for the query
// parser to accept or refuse.
export const normalizeOrderByDirections = (orderBy: unknown): unknown => {
  if (isString(orderBy)) {
    return DIRECTION_BY_SHORT_FORM[orderBy.toLowerCase()] ?? orderBy;
  }

  if (Array.isArray(orderBy)) {
    return orderBy.map(normalizeOrderByDirections);
  }

  if (isObject(orderBy)) {
    return Object.fromEntries(
      Object.entries(orderBy).map(([field, direction]) => [
        field,
        normalizeOrderByDirections(direction),
      ]),
    );
  }

  return orderBy;
};
