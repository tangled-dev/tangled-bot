import {Database} from '../database';
import _ from 'lodash';

export default class Strategy {
    constructor(database) {
        this.database = database;
    }

    list(where, orderBy, limit) {
        return new Promise(resolve => {
            let {
                    sql,
                    parameters
                } = Database.buildQuery('SELECT * FROM strategy', where, orderBy, limit);
            this.database.all(sql, parameters, (err, rows) => {
                resolve(rows);
            });
        });
    }

    get(where) {
        return new Promise(resolve => {
            let {
                    sql,
                    parameters
                } = Database.buildQuery('SELECT * FROM strategy', where);
            this.database.get(sql, parameters, (err, row) => {
                resolve(row);
            });
        });
    }

    /**
     * adds an order's amount to the strategy, or takes back (a negative amount)
     * what the order did not fill
     */
    addAmountTraded(strategyID, amount) {
        return new Promise((resolve, reject) => {
            this.database.run('UPDATE strategy SET amount_traded = MAX(0, COALESCE(amount_traded, 0) + ?) WHERE strategy_id = ?', [
                amount,
                strategyID
            ], err => err ? reject(err) : resolve());
        });
    }

    upsert(strategy) {
        return new Promise((resolve, reject) => {
            const strategyID = strategy.strategy_id === undefined ? Database.generateID(16) : strategy.strategy_id;
            this.database.run(`INSERT INTO strategy (strategy_id,
                                                     strategy_description,
                                                     strategy_type, exchange_id,
                                                     symbol,
                                                     order_type,
                                                     order_ttl,
                                                     amount,
                                                     price_min, price_max,
                                                     amount_traded,
                                                     total_budget, extra_config,
                                                     last_run_timestamp,
                                                     last_run_status,
                                                     status)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                                       ?, ?)`, [
                strategyID,
                strategy.strategy_description,
                strategy.strategy_type,
                strategy.exchange_id,
                strategy.symbol,
                strategy.order_type,
                strategy.order_ttl,
                strategy.amount,
                strategy.price_min,
                strategy.price_max,
                strategy.amount_traded,
                strategy.total_budget,
                strategy.extra_config,
                strategy.last_run_timestamp,
                strategy.last_run_status,
                strategy.status === undefined ? 1 : strategy.status
            ], (err) => {
                if (err) {
                    err.message.startsWith('SQLITE_CONSTRAINT') ? console.log(`[database] strategy ${strategyID} already exits`) : console.error(err.message);
                    if (!strategy.strategy_id) {
                        return reject(err.message);
                    }
                    else {
                        const set = _.pick(strategy, [
                            'strategy_description',
                            'strategy_type',
                            'exchange_id',
                            'symbol',
                            'order_type',
                            'order_ttl',
                            'amount',
                            'price_min',
                            'price_max',
                            'amount_traded',
                            'total_budget',
                            'extra_config',
                            'last_run_timestamp',
                            'last_run_status',
                            'status'
                        ]);
                        const {
                                  sql,
                                  parameters
                              }   = Database.buildUpdate('UPDATE strategy', set, {strategy_id: strategy.strategy_id});
                        this.database.run(sql, parameters, err => {
                            console.log(`[database] update strategy with id ${strategy.strategy_id}`);
                            return err ? reject(err.message) : this.get({strategy_id: strategyID}).then(resolve).catch(reject);
                        });
                        return;
                    }
                }
                this.get({strategy_id: strategyID}).then(resolve).catch(reject)
            });
        });
    }
}
