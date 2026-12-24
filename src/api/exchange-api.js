import axios from 'axios';
import config from '../config/config';


/*
 type OrderState = "NEW" | "ACTIVE" | "PARTIALLY_FILLED" | "COMPLETED" | "CANCELLED" | "REJECTED";
 type OrderAction = "BID" | "ASK";
 type OrderType = "GTC" | "IOC" | "IOC_BUDGET" | "FOK" | "FOK_BUDGET";
 type Symbol = "MLX_USDC";
 type TimeFrame = 'M1' | 'M5' | 'M15' | 'H1' | 'H4' | 'D1' | 'W1';
 type Order = {
 price: number;
 size: number;
 userCookie: number;
 action: OrderAction;
 orderType: OrderType;
 deals: any;
 }
 */

class ExchangeApi {

    constructor(exchange, baseURL) {
        this.exchange = exchange;
        this.api      = axios.create({
            baseURL,
            timeout: 10000
        });
    }

    setApiKey(apiKey) {
        this.apiKey = apiKey;
    }

    _withApiKey(url) {
        if (!this.apiKey) {
            throw Error(`exchange_api_key_not_configured:${this.exchange}`);
        }
        return `${url}&idem_api_token=${this.apiKey}`;
    }

    async getState() {
        return (await this.api.get(this._withApiKey(`/api_public.php?endpoint=exchange_get_user_state`))).data;
    }

    /**
     * the account's open orders. Throws when the exchange did not answer with
     * the account: no answer never reads as "no open orders"
     */
    async listActiveOrders() {
        const state = await this.getState();
        if (!Array.isArray(state?.accounts)) {
            throw Error(`${this.exchange}: no account state (${this._reason(state)})`);
        }
        return state.activeOrders || [];
    }

    _reason(answer) {
        return (answer?.result_error || []).map(e => e?.message).filter(Boolean).join(', ') || `code ${answer?.code}`;
    }

    async getOrderBook(symbol, depth = 100) {
        return (await this.api.get(this._withApiKey(`/api_public.php?endpoint=exchange_get_order_book&currency_pair_symbol=${symbol}&depth=${depth}`))).data;
    }

    async listOpenOrders(symbol, timestamp = Math.floor(Date.now() / 1000), limit = 100) {
        return (await this.api.get(this._withApiKey(`/api_public.php?endpoint=exchange_get_order_list&currency_pair_symbol=${symbol}&timestamp=${timestamp}&limit=${limit}`))).data;
    }

    async listTrades(symbol, timestamp = Math.floor(Date.now() / 1000), limit = 100) {
        return (await this.api.get(this._withApiKey(`/api_public.php?endpoint=exchange_get_trade_list&currency_pair_symbol=${symbol}&timestamp=${timestamp}&limit=${limit}`))).data;
    }

    async getStats(symbol, timeFrame) {
        return (await this.api.get(this._withApiKey(`/api_public.php?endpoint=exchange_get_currency_pair_stat&currency_pair_symbol=${symbol}&time_frame=${timeFrame}`))).data;
    }

    _validateOrder(symbol, order) {
        const symbolConfig = config.EXCHANGE_CONFIG[symbol.toLowerCase()];
        if (!symbolConfig) {
            return {
                valid: false,
                error: 'exchange_config_not_found'
            };
        }

        if (order.size < symbolConfig.order_size_min) {
            return {
                valid: false,
                error: 'exchange_config_order_size_min_error'
            };
        }
        if (order.size > symbolConfig.order_size_max) {
            return {
                valid: false,
                error: 'exchange_config_order_size_max_error'
            };
        }
        if (order.price < symbolConfig.order_price_min) {
            return {
                valid: false,
                error: 'exchange_config_order_price_min_error'
            };
        }
        if (order.price > symbolConfig.order_price_max) {
            return {
                valid: false,
                error: 'exchange_config_order_price_max_error'
            };
        }

        return {valid: true};
    }

    async insertOrder(symbol, order) {
        const validation = this._validateOrder(symbol, order);
        if (!validation.valid) {
            throw Error(`exchange_config_order_${symbol.toLowerCase()}:${validation.error}`);
        }

        const url = this._withApiKey(`/api_public.php?endpoint=exchange_insert_order`);
        let answer;
        try {
            answer = (await this.api.post(url, {
                currency_pair_symbol: symbol,
                amount              : order.size,
                price               : order.price,
                action              : order.action
            })).data;
        }
        catch (e) {
            const error      = Error(`${this.exchange}: order not answered (${e.message})`);
            // a 4xx is a refusal; a timeout, a lost connection or a 5xx says
            // nothing about whether the order is in the book
            error.unanswered = !(e.response?.status < 500);
            throw error;
        }

        if (answer?.status && answer.order_id) {
            return answer;
        }
        const error      = Error(`${this.exchange}: order refused (${this._reason(answer)})`);
        error.unanswered = !answer || typeof answer !== 'object';
        throw error;
    }

    async cancelOrder(symbol, orderId) {
        const answer = (await this.api.post(this._withApiKey(`/api_public.php?endpoint=exchange_cancel_order`), {
            currency_pair_symbol: symbol,
            order_id            : orderId
        })).data;
        if (answer?.status === false) {
            throw Error(`${this.exchange}: cancel of order ${orderId} refused (${this._reason(answer)})`);
        }
        return answer;
    }
}


const tangledExchangeApi  = new ExchangeApi('tangled', config.TANGLED_EXCHANGE_API_ENDPOINT);
const fiatleakExchangeAPI = new ExchangeApi('fiatleak', config.FIATLEAK_EXCHANGE_API_ENDPOINT);
export default {
    get(exchange) {
        switch (exchange) {
            case 'tangled':
                return tangledExchangeApi;
            case 'fiatleak':
                return fiatleakExchangeAPI;
            default:
                throw 'unknown_exchange_api';
        }
    }
};
