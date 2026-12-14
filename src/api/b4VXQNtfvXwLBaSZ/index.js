import Endpoint from '../endpoint';
import database from '../../database/database';


const ORDER_BY = ['timestamp desc', 'timestamp asc'];
const LIMIT_MAX = 1000;

/**
 * api list_order
 */
class _b4VXQNtfvXwLBaSZ extends Endpoint {
    constructor() {
        super('b4VXQNtfvXwLBaSZ');
    }

    /**
     * returns the bot's orders, newest first: what the browser's Trade page
     * shows of them (no user cookie)
     * @param app
     * @param req (p0: exchange [tangled.com or fiatleak.com], p1: symbol,
     *     p2: order_by="timestamp desc" (or "timestamp asc"), p3:
     *     record_limit=200 (at most 1000))
     * @param res
     */
    handler(app, req, res) {
        const {
                  p0,
                  p1: symbol,
                  p2,
                  p3
              }        = req.query;
        const exchange = p0 ? this.exchangeIds[p0.toLowerCase()] : undefined;
        const orderBy  = p2 ? String(p2).trim().toLowerCase() : ORDER_BY[0];
        const limit    = p3 === undefined || p3 === '' ? 200 : Number(p3);
        if ((p0 && !exchange) || !ORDER_BY.includes(orderBy) || !Number.isInteger(limit) || limit < 1 || limit > LIMIT_MAX) {
            return res.status(400).send({
                api_status : 'fail',
                api_message: `p0<exchange> must be tangled.com or fiatleak.com, p2<order_by> one of ${ORDER_BY.join(', ')}, p3<record_limit> 1 to ${LIMIT_MAX}`
            });
        }

        const orderRepository = database.getRepository('order');
        orderRepository.list({
            exchange_id: exchange,
            symbol
        }, orderBy, limit)
                       .then(orders => {
                           res.send({
                               api_status: 'success',
                               order_list: (orders || []).map(({user_cookie, ...order}) => order)
                           });
                       })
                       .catch(e => res.send({
                           api_status : 'fail',
                           api_message: `unexpected generic api error: (${e})`
                       }));
    }
}


export default new _b4VXQNtfvXwLBaSZ();
