/*!
 * Copyright (C) Microsoft Corporation. All rights reserved.
 * This file is auto-generated. Do not modify it manually.
 * Changes to this file may be overwritten.
 */

export const dataSourcesInfo = {
  "annotations": {
    "tableId": "",
    "version": "",
    "primaryKey": "annotationid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "audits": {
    "tableId": "",
    "version": "",
    "primaryKey": "auditid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "ibkyf11_hubasksthestockassistant": {
    "tableId": "",
    "version": "",
    "primaryKey": "",
    "dataSourceType": "Connector",
    "apis": {
      "Run": {
        "path": "/{connectionId}/triggers/manual/run",
        "method": "POST",
        "parameters": [
          {
            "name": "connectionId",
            "in": "path",
            "required": true,
            "type": "string"
          },
          {
            "name": "input",
            "in": "body",
            "required": true,
            "type": "object"
          },
          {
            "name": "api-version",
            "in": "query",
            "required": true,
            "type": "string"
          }
        ],
        "responseInfo": {
          "200": {
            "type": "object"
          },
          "default": {
            "type": "object"
          }
        }
      }
    }
  },
  "roles": {
    "tableId": "",
    "version": "",
    "primaryKey": "roleid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_allocationruns": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_allocationrunid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_assignments": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_assignmentid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_basketmaps": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_basketmapid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_comments": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_commentid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_comtraspositions": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_comtraspositionid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_contractinvoices": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_contractinvoiceid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_counterprofiles": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_counterprofileid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_countlines": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_countlineid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_countsheets": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_countsheetid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_directlots": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_directlotid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_auctionlots": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_auctionlotid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_weeklyperiods": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_weeklyperiodid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_weeklyshipments": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_weeklyshipmentid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_weeklytransfers": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_weeklytransferid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_weeklydirectlots": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_weeklydirectlotid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_weeklyauctionlots": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_weeklyauctionlotid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_weeklycontractlines": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_weeklycontractlineid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_directpurchases": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_directpurchaseid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_engineruns": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_enginerunid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_exceptions": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_exceptionid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_issues": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_issueid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_kpisnapshots": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_kpisnapshotid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_mappingchanges": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_mappingchangeid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_outturnmaps": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_outturnmapid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_packtypes": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_packtypeid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_reconitems": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_reconitemid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_recounts": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_recountid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_settings": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_settingid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_shipments": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_shipmentid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_signoffs": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_signoffid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_sites": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_siteid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_stacks": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_stackid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_stocktakes": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_stocktakeid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_subproducts": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_subproductid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_transferlines": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_transferlineid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_variances": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_varianceid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_weightickets": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_weighticketid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_xbsimports": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_xbsimportid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_xbslines": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_xbslineid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "stk_xbsstuffings": {
    "tableId": "",
    "version": "",
    "primaryKey": "stk_xbsstuffingid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "systemuserrolescollection": {
    "tableId": "",
    "version": "",
    "primaryKey": "systemuserroleid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "systemusers": {
    "tableId": "",
    "version": "",
    "primaryKey": "systemuserid",
    "dataSourceType": "Dataverse",
    "apis": {}
  }
};
