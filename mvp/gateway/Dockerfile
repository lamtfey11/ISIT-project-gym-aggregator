FROM nginx:1.27-alpine

COPY mvp/gateway/nginx.conf /etc/nginx/nginx.conf
COPY src/local/L4/damakalshchikov/gw_ratelimit/dist/gw_ratelimit.js /etc/nginx/njs/gw_ratelimit.js

COPY mvp/mobile_app/dist /usr/share/nginx/html
COPY mvp/admin_web/dist /usr/share/nginx/html/admin

EXPOSE 80
