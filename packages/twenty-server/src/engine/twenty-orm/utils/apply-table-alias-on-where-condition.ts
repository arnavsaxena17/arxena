import { isArray, isObject, isString } from '@sniptt/guards';
import {
  type WhereClause,
  type WhereClauseCondition,
} from 'typeorm/query-builder/WhereClause';

type ApplyTableAliasOnWhereConditionParams = {
  condition: WhereClauseCondition;
  tableName: string;
  aliasName: string;
};

const SUBQUERY_PATTERN = /\(\s*SELECT\s/i;

export const applyTableAliasOnWhereCondition = ({
  condition,
  tableName,
  aliasName,
}: ApplyTableAliasOnWhereConditionParams): WhereClauseCondition => {
  if (isString(condition)) {
    // One condition can name the column twice ("a"."x" IS NULL OR "a"."x" = '')
    if (!SUBQUERY_PATTERN.test(condition)) {
      return condition.replace(
        new RegExp(`(?<![\\w."])("?)${aliasName}\\1(?=\\.)`, 'g'),
        `$1${tableName}$1`,
      );
    }

    // A subquery declares the alias itself, so only the outer, first reference
    // may change: renaming the inner ones would point them at the outer row
    const conditionParts = condition.split('.');

    if (conditionParts.length === 1) {
      return condition;
    }

    const [tableNamePart, ...rest] = conditionParts;

    return `${tableNamePart.replace(aliasName, tableName)}.${rest.join('.')}`;
  }

  if (isArray(condition)) {
    return condition.map((where: WhereClause) => {
      return {
        ...where,
        condition: applyTableAliasOnWhereCondition({
          condition: where.condition,
          tableName,
          aliasName,
        }),
      };
    });
  }

  if (isObject(condition)) {
    if ('condition' in condition) {
      return {
        ...condition,
        condition: applyTableAliasOnWhereCondition({
          condition: condition.condition,
          tableName,
          aliasName,
        }),
      };
    }

    if ('operator' in condition) {
      return condition;
    }
  }

  return condition;
};
