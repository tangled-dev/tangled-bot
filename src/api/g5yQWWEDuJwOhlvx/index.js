import Endpoint from '../endpoint';
import database from '../../database/database';


/**
 * api list_exchange_api_key_status
 */
class _g5yQWWEDuJwOhlvx extends Endpoint {
    constructor() {
        super('g5yQWWEDuJwOhlvx');
    }

    /**
     * returns, for each exchange, whether the bot holds its api key and when
     * it was saved: nothing of the key itself, not even masked, so a caller
     * that only needs to know a key is there never receives any of it
     * @param app
     * @param req
     * @param res
     */
    handler(app, req, res) {
        const configRepository = database.getRepository('config');
        Promise.all(Object.entries(this.exchangeIds).map(([name, exchange]) => configRepository.getConfig(`${exchange}_exchange_api_key`)
                                                                                         .then(apiKey => ({
                                                                                             exchange   : name,
                                                                                             saved      : !!apiKey?.value,
                                                                                             create_date: apiKey?.value ? apiKey.create_date ?? null : null
                                                                                         }))))
               .then(list => res.send({
                   api_status                 : 'success',
                   exchange_api_key_status_list: list
               }))
               .catch(e => res.send({
                   api_status : 'fail',
                   api_message: `unexpected generic api error: (${e})`
               }));
    }
}


export default new _g5yQWWEDuJwOhlvx();
